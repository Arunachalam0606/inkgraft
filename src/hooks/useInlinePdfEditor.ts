// Editing engine for the in-place PDF editor, exposed as one hook so any editor shell can drive it:
// text runs read from the content stream, inline edits and inspector styles written back into it
// (lib/pdfTextEdit.ts), a live preview rendered from the edited bytes, multi-selection, drag/nudge moves with
// sub-point precision, touch (pointer events: tap selects, long-press types), undo/redo, keyboard shortcuts and
// the font-consent flow for characters the PDF's own font doesn't have (lib/fontFallback.ts).
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { OPS, type PDFDocumentProxy, type PageViewport } from 'pdfjs-dist';

import type { LoadedPdf } from '../components/pages';
import { useCompact } from '../components/Sheet';
import { unsupportedChars } from '../lib/ops';
import { baseName, download, formatBytes, openPdf, renderPage } from '../lib/pdf';
import { applyInPlaceEdits, hexToRgbTuple, type FontFamilyKind, type InPlaceOverlay } from '../lib/pdfEdit';
import {
  analyzePageText, editChanges, matchPdfjsFonts, missingGlyphs,
  type FontProbes, type ItemEdit, type PageTextAnalysis, type TextRunItem,
  type Mat,
} from '../lib/pdfTextEdit';
import {
  applyEditsWithFonts, planFont, programProbe, rankOpenFonts,
  type FontChoice, type FontPlan, type FontSource, type ProgramData, type RankedFont, type Tier,
} from '../lib/fontFallback';
import { fontUrl } from '../lib/openFonts';
import { analyzePageImages, applyImageEdits, imageBox, matrixForBox, type ImageEdit, type PageImage } from '../lib/pdfImageEdit';
import { planRoom, strayInk, type Rect } from '../lib/makeRoom';
import { handleSigns, rotate, type Box } from '../lib/transform';
import type { TransformInfo } from '../components/TransformBox';
import type { PdfFontModel } from '../lib/pdfFonts';
import { readImageAsPng, type SignatureResult } from './useEditPdfLogic';

export type OverlayKind = 'text' | 'white' | 'mark' | 'image';

export interface OverlayElement {
  id: number;
  page: number;
  kind: OverlayKind;
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  /** degrees clockwise about the box centre */
  rot?: number;
  text?: string;
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  fontFamily?: FontFamilyKind;
  img?: { url: string; png: Uint8Array };
  isSignature?: boolean;
  /** images only: push the text below out of the way (computed on render, never stored in the edits) */
  makeRoom?: boolean;
}

export type RoomStatus = { moved: number; pt: number; warn?: boolean } | { refused: number };

export type Tool = 'select' | 'text';

/** A text run as the canvas draws it: viewport geometry in points (scale 1) plus its edit and font state. */
export interface RunView {
  id: string;
  item: TextRunItem;
  edit?: ItemEdit;
  text: string;
  /** baseline origin after any move, viewport points (y down) */
  x: number;
  y: number;
  /** degrees clockwise on screen */
  angle: number;
  width: number;
  size: number;
  ascent: number;
  descent: number;
  color: string;
  opacity: number;
  letterSpacing: number;
  bold: boolean;
  italic: boolean;
  /** CSS font-family for live typing: the PDF's own font, attached by pdf.js as a FontFace */
  cssFamily: string;
  selected: boolean;
  /** characters of the current text the original font can't draw (or shape) */
  missing: string[];
  tier?: Tier;
  tierLabel?: string;
}

export interface ConsentRequest {
  id: string;
  text: string;
  original: string;
  model: PdfFontModel;
  missing: string[];
  cssFamily: string;
  plan?: FontPlan;
  ranked?: RankedFont[];
}

export interface InspectorValues {
  count: number;
  fontName?: string;
  /** what the selection is drawn with: its embedded font, the viewer's standard font, or a substitute tier */
  fontStatus: 'embedded' | 'standard' | 'missing' | Tier | 'mixed';
  fontNote: string;
  pickedFamily?: string;
  size?: number;
  color?: string;
  opacity?: number;
  letterSpacing?: number;
  /** single-line runs have no line height */
  lineHeight: null;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** baseline origin of the first selected run, viewport points from the page's top-left */
  x?: number;
  y?: number;
}

export interface InspectorPatch {
  size?: number;
  color?: string;
  opacity?: number;
  letterSpacing?: number;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  x?: number;
  y?: number;
  /** an open font for the whole of each selected run, or null for its original font */
  family?: string | null;
}

/** A picture of the PDF as the canvas shows it: its box in viewport points. */
export interface ImageView { id: string; box: Box; selected: boolean; edited: boolean }

interface Snapshot { edits: Record<string, ItemEdit>; overlays: OverlayElement[]; imageEdits: Record<string, ImageEdit> }
export interface Selection { runs: string[]; overlays: number[]; images: string[] }

const EMPTY: Selection = { runs: [], overlays: [], images: [] };
const LONG_PRESS_MS = 450;
const DRAG_SLOP_PX = 4;
let nextOverlayId = 1;

const fetchFont = async (file: string) => new Uint8Array(await (await fetch(fontUrl(file))).arrayBuffer());
const same = <T,>(xs: T[]): T | undefined => (xs.length && xs.every((x) => x === xs[0]) ? xs[0] : undefined);
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const pageOf = (id: string) => Number(/^p(\d+)-/.exec(id)?.[1] ?? 0);

/** A run's baseline origin (after any move), angle on screen and size factor, in viewport points. */
function placeRun(vp: PageViewport, item: TextRunItem, edit?: ItemEdit) {
  const mx = item.origin[0] + (edit?.dx ?? 0), my = item.origin[1] + (edit?.dy ?? 0);
  const [x, y] = vp.convertToViewportPoint(mx, my);
  const [x2, y2] = vp.convertToViewportPoint(mx + item.dir[0], my + item.dir[1]);
  return { x, y, angle: (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI, k: (edit?.size ?? item.size) / item.size };
}

function runRect(vp: PageViewport, item: TextRunItem, edit?: ItemEdit): Rect {
  const { x, y, k } = placeRun(vp, item, edit);
  return { x0: x, y0: y - item.ascent * k, x1: x + item.width * k, y1: y - item.descent * k };
}

/** The upright box around an overlay, rotation included. */
function overlayRect(o: OverlayElement, w: number, h: number): Rect {
  const a = ((o.rot ?? 0) * Math.PI) / 180;
  const bw = o.fw * w, bh = o.fh * h;
  const hw = (Math.abs(bw * Math.cos(a)) + Math.abs(bh * Math.sin(a))) / 2;
  const hh = (Math.abs(bw * Math.sin(a)) + Math.abs(bh * Math.cos(a))) / 2;
  const cx = o.fx * w + bw / 2, cy = o.fy * h + bh / 2;
  return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
}

export function useInlinePdfEditor(pdf: LoadedPdf, onDone: (detail: string) => void, onError: (message?: string) => void) {
  const boxRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const fontDocRef = useRef<Promise<PDFDocumentProxy> | undefined>(undefined);
  const libDocRef = useRef<Promise<PDFDocument> | undefined>(undefined);
  const analysesRef = useRef(new Map<number, PageTextAnalysis>());
  const viewportsRef = useRef(new Map<number, PageViewport>());
  const programsRef = useRef(new Map<string, ProgramData>());
  const familiesRef = useRef(new Map<string, string>());
  const probesRef = useRef<FontProbes>(new Map());
  const imagesRef = useRef(new Map<number, PageImage[]>());
  const originalUrlsRef = useRef(new Map<number, string>());
  const previewDocRef = useRef<PDFDocumentProxy | undefined>(undefined);
  /** pixels of each original page render, to spot things that can't be moved */
  const inkRef = useRef(new Map<number, ImageData>());

  const [page, setPageState] = useState(1);
  const [pageUrl, setPageUrl] = useState<string>();
  const [pageSize, setPageSize] = useState({ w: 612, h: 792 });
  const [boxW, setBoxW] = useState(800);
  const [runsVersion, setRunsVersion] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [edits, setEdits] = useState<Record<string, ItemEdit>>({});
  const [overlays, setOverlays] = useState<OverlayElement[]>([]);
  const [imageEdits, setImageEdits] = useState<Record<string, ImageEdit>>({});
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [selection, setSelection] = useState<Selection>(EMPTY);
  const [tool, setTool] = useState<Tool>('select');
  const [editing, setEditing] = useState<{ id: string; draft: string; caret?: { x: number; y: number } }>();
  const [fontChoices, setFontChoices] = useState(new Map<string, FontChoice>());
  const [tiers, setTiers] = useState<Record<string, { tier: Tier; label: string }>>({});
  const [consent, setConsent] = useState<ConsentRequest>();
  const [sigOpen, setSigOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const src: FontSource = useMemo(() => ({ programs: programsRef.current, loadFile: fetchFont }), []);
  const scale = boxW / Math.max(1, pageSize.w);
  const trackUrl = useCallback((url: string) => { objectUrlsRef.current.push(url); return url; }, []);

  // ---------- history ----------
  const stateRef = useRef<Snapshot>({ edits, overlays, imageEdits });
  stateRef.current = { edits, overlays, imageEdits };
  const remember = useCallback(() => { setPast((p) => [...p.slice(-199), stateRef.current]); setFuture([]); }, []);
  const undo = useCallback(() => {
    setEditing(undefined);
    setPast((p) => {
      if (!p.length) return p;
      setFuture((f) => [stateRef.current, ...f]);
      setEdits(p[p.length - 1].edits);
      setOverlays(p[p.length - 1].overlays);
      setImageEdits(p[p.length - 1].imageEdits);
      return p.slice(0, -1);
    });
  }, []);
  const redo = useCallback(() => {
    setEditing(undefined);
    setFuture((f) => {
      if (!f.length) return f;
      setPast((p) => [...p, stateRef.current]);
      setEdits(f[0].edits);
      setOverlays(f[0].overlays);
      setImageEdits(f[0].imageEdits);
      return f.slice(1);
    });
  }, []);

  // ---------- documents ----------
  useEffect(() => {
    fontDocRef.current = openPdf(pdf.bytes, undefined, { fontExtraProperties: true });
    libDocRef.current = PDFDocument.load(pdf.bytes);
    for (const m of [analysesRef, viewportsRef, programsRef, familiesRef, probesRef, originalUrlsRef, inkRef, imagesRef]) m.current.clear();
    setPageState(1);
    setPageUrl(undefined);
    setEdits({});
    setOverlays([]);
    setImageEdits({});
    setPast([]);
    setFuture([]);
    setSelection(EMPTY);
    setEditing(undefined);
    setFontChoices(new Map());
    setTiers({});
    const fontDoc = fontDocRef.current;
    return () => {
      void fontDoc.then((d) => d.loadingTask.destroy());
      void previewDocRef.current?.loadingTask.destroy();
      previewDocRef.current = undefined;
    };
  }, [pdf]);

  /** Read a page's runs from the content stream; tie each font to pdf.js's converted program + FontFace. */
  const loadPage = useCallback(async (n: number) => {
    if (analysesRef.current.has(n)) return;
    const [fontDoc, libDoc] = await Promise.all([fontDocRef.current!, libDocRef.current!]);
    const p = await fontDoc.getPage(n);
    viewportsRef.current.set(n, p.getViewport({ scale: 1 }));
    const ops = await p.getOperatorList(); // also attaches the page's fonts to document.fonts
    const loaded = new Set<string>();
    ops.fnArray.forEach((fn, i) => { if (fn === OPS.setFont) loaded.add(String(ops.argsArray[i][0])); });
    const tc = await p.getTextContent();
    const items = tc.items.filter((it) => 'str' in it) as { fontName: string; transform: number[] }[];
    for (const [loadedName, fontId] of matchPdfjsFonts(analyzePageText(libDoc, n - 1), items)) {
      familiesRef.current.set(fontId, loadedName);
      if (programsRef.current.has(fontId) || !loaded.has(loadedName)) continue;
      const obj = p.commonObjs.get(loadedName) as { data?: Uint8Array; toFontChar?: Map<number, number> } | undefined;
      if (!obj?.data) continue;
      const prog = { data: obj.data, toFontChar: obj.toFontChar };
      programsRef.current.set(fontId, prog);
      const probe = await programProbe(prog);
      if (probe) probesRef.current.set(fontId, probe);
    }
    // re-read with the program probes: "is this glyph really there?" is answered by the embedded font itself
    analysesRef.current.set(n, analyzePageText(libDoc, n - 1, new Map(), probesRef.current));
    imagesRef.current.set(n, analyzePageImages(libDoc, n - 1).images);
    setRunsVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoadingPage(true);
    void (async () => {
      try {
        await loadPage(page);
        const vp = viewportsRef.current.get(page)!;
        if (!alive) return;
        setPageSize({ w: vp.width, h: vp.height });
        if (!originalUrlsRef.current.has(page)) {
          const canvas = await renderPage(await fontDocRef.current!, page, { width: 1200 });
          originalUrlsRef.current.set(page, canvas.toDataURL('image/png'));
          inkRef.current.set(page, canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height));
          setRunsVersion((v) => v + 1);
        }
        if (alive) setPageUrl((cur) => cur ?? originalUrlsRef.current.get(page));
      } catch (err) {
        if (alive) onError((err as Error).message);
      } finally {
        if (alive) setLoadingPage(false);
      }
    })();
    return () => { alive = false; };
  }, [page, loadPage, onError]);

  // ---------- make room: text shifts derived from the images' current boxes, so undo/move/delete need no code ----------
  const room = useMemo(() => {
    void runsVersion;
    const shifts: Record<string, { dx: number; dy: number }> = {};
    const status = new Map<number, RoomStatus>();
    for (const n of new Set(overlays.filter((o) => o.makeRoom).map((o) => o.page))) {
      const analysis = analysesRef.current.get(n);
      const vp = viewportsRef.current.get(n);
      if (!analysis || !vp || vp.rotation % 360) continue;
      const items = analysis.items.filter((it) => it.editable && Math.abs(placeRun(vp, it, edits[it.id]).angle) < 0.5);
      const images = overlays.filter((o) => o.page === n && o.makeRoom);
      const rects = images.map((o) => overlayRect(o, vp.width, vp.height));
      const movable = items.filter((it) => edits[it.id]?.text !== '').map((it) => ({ id: it.id, box: runRect(vp, it, edits[it.id]) }));
      const plan = planRoom(movable, rects, vp.height);
      const [ax, ay] = vp.convertToPdfPoint(0, 0);
      for (const [id, s] of plan.shifts) {
        const [bx, by] = vp.convertToPdfPoint(0, s);
        shifts[id] = { dx: bx - ax, dy: by - ay };
      }
      const ink = inkRef.current.get(n);
      // where the original render has text, padded for overshoot and antialiasing
      const holes = analysis.items.filter((it) => it.editable).map((it) => {
        const r = runRect(vp, it);
        return { x0: r.x0 - 1.5, y0: r.y0 - 1.5, x1: r.x1 + 1.5, y1: r.y1 + 1.5 };
      });
      images.forEach((o, i) => {
        if (plan.offLines) { status.set(o.id, { refused: plan.offLines }); return; }
        const region = { ...rects[i] };
        for (const r of movable) {
          const s = plan.shifts.get(r.id);
          if (!s || r.box.y1 + s <= rects[i].y0 || r.box.x0 >= rects[i].x1 || r.box.x1 <= rects[i].x0) continue;
          region.x0 = Math.min(region.x0, r.box.x0);
          region.x1 = Math.max(region.x1, r.box.x1);
          region.y1 = Math.max(region.y1, r.box.y1 + s);
        }
        // table rules and borders run past the text, outside the boxes it is drawn in
        region.x0 -= 12;
        region.x1 += 12;
        // a few stray pixels are glyph overshoot; a hairline across a column is hundreds
        const warn = !!ink && strayInk(ink.data, ink.width, ink.width / vp.width, region, holes, [...ink.data.subarray((ink.width * 2 + 2) * 4, (ink.width * 2 + 2) * 4 + 3)] as [number, number, number]) > 40;
        status.set(o.id, { moved: plan.images[i].lines, pt: Math.round(plan.images[i].pt), warn });
      });
    }
    return { shifts, status };
  }, [overlays, edits, runsVersion]);

  /** The user's edits plus the derived shifts: what the canvas, the preview and the export all draw. */
  const effectiveEdits = useMemo(() => {
    const out = { ...edits };
    for (const [id, s] of Object.entries(room.shifts)) out[id] = { ...out[id], dx: (out[id]?.dx ?? 0) + s.dx, dy: (out[id]?.dy ?? 0) + s.dy };
    return out;
  }, [edits, room]);

  // ---------- runs on the current page ----------
  const runs: RunView[] = useMemo(() => {
    void runsVersion;
    const analysis = analysesRef.current.get(page);
    const vp = viewportsRef.current.get(page);
    if (!analysis || !vp) return [];
    return analysis.items.filter((it) => it.editable).map((item) => {
      const edit = effectiveEdits[item.id];
      const text = edit?.text ?? item.text;
      const { x, y, angle, k } = placeRun(vp, item, edit);
      const loaded = familiesRef.current.get(item.fontId);
      const generic = item.mono ? 'monospace' : item.serif ? 'serif' : 'sans-serif';
      return {
        id: item.id, item, edit, text, x, y, angle,
        width: item.width * k, size: item.size * k, ascent: item.ascent * k, descent: item.descent * k,
        color: edit?.color ?? item.color, opacity: edit?.opacity ?? item.opacity, letterSpacing: edit?.letterSpacing ?? item.charSpacing,
        bold: !!edit?.bold || item.bold, italic: !!edit?.italic || item.italic,
        // pdf.js's converted subset has no reliable Unicode cmap beyond Latin: type those scripts in a real font
        cssFamily: /[^\u0000-\u024F\u2000-\u22FF]/.test(text) ? `system-ui, 'Noto Sans', ${generic}` : loaded ? `"${loaded}", ${generic}` : generic,
        selected: selection.runs.includes(item.id),
        missing: text !== item.text ? missingGlyphs(analysis, item.id, text) : [],
        tier: tiers[item.id]?.tier, tierLabel: tiers[item.id]?.label,
      };
    });
  }, [page, effectiveEdits, tiers, runsVersion, selection]);

  const runById = useCallback((id: string) => runs.find((r) => r.id === id), [runs]);
  const pageEdits = useMemo(() => Object.entries(effectiveEdits).filter(([id]) => pageOf(id) === page), [effectiveEdits, page]);

  // ---------- the PDF's own pictures on the current page ----------
  const images: ImageView[] = useMemo(() => {
    void runsVersion;
    const vp = viewportsRef.current.get(page);
    if (!vp) return [];
    return (imagesRef.current.get(page) ?? []).flatMap((img) => {
      const edit = imageEdits[img.id];
      if (!img.movable || edit?.deleted) return [];
      const box = imageBox(edit?.m ?? img.m, vp.transform as Mat);
      // page-sized pictures (backgrounds, scans) would take every tap
      if (!edit && box.w * box.h > 0.85 * vp.width * vp.height) return [];
      return [{ id: img.id, box, selected: selection.images.includes(img.id), edited: !!edit }];
    });
  }, [page, imageEdits, runsVersion, selection]);
  const pageImageEdits = useMemo(() => Object.entries(imageEdits).filter(([id]) => pageOf(id) === page), [imageEdits, page]);

  // ---------- live preview: render the page from the actually edited PDF ----------
  useEffect(() => {
    const original = originalUrlsRef.current.get(page);
    const effective = new Map(pageEdits);
    if (editing) effective.set(editing.id, { ...(effectiveEdits[editing.id] ?? {}), text: '' }); // the caret's text replaces the run
    const analysis = analysesRef.current.get(page);
    const active = analysis
      ? [...effective].filter(([id, e]) => { const it = analysis.items.find((i) => i.id === id); return it && editChanges(it, e); })
      : [];
    if (!active.length && !pageImageEdits.length) {
      if (original) setPageUrl(original);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        setRendering(true);
        try {
          const doc = await PDFDocument.load(pdf.bytes);
          const outcomes = await applyEditsWithFonts(doc, new Map(active), { src, choices: fontChoices, probes: probesRef.current });
          applyImageEdits(doc, new Map(pageImageEdits));
          const preview = await openPdf(await doc.save());
          const canvas = await renderPage(preview, page, { width: 1200 });
          if (!alive) { void preview.loadingTask.destroy(); return; }
          void previewDocRef.current?.loadingTask.destroy();
          previewDocRef.current = preview;
          setPageUrl(canvas.toDataURL('image/png'));
          setTiers((prev) => ({
            ...prev,
            ...Object.fromEntries(outcomes.filter((o) => o.result !== 'deleted').map((o) => [o.id, { tier: o.tier, label: o.label }])),
          }));
        } catch (err) {
          if (alive) onError((err as Error).message);
        } finally {
          if (alive) setRendering(false);
        }
      })();
    }, 120);
    return () => { alive = false; clearTimeout(timer); };
  }, [pdf, page, pageEdits, pageImageEdits, editing, effectiveEdits, fontChoices, src, onError]);

  // ---------- selection ----------
  const selectRun = useCallback((id: string, additive = false) => {
    setSelection((s) => (additive
      ? { ...s, runs: s.runs.includes(id) ? s.runs.filter((r) => r !== id) : [...s.runs, id] }
      : { ...EMPTY, runs: [id] }));
  }, []);
  const selectOverlay = useCallback((id: number, additive = false) => {
    setSelection((s) => (additive
      ? { ...s, overlays: s.overlays.includes(id) ? s.overlays.filter((o) => o !== id) : [...s.overlays, id] }
      : { ...EMPTY, overlays: [id] }));
  }, []);
  const selectImage = useCallback((id: string) => setSelection((s) => (s.images.length === 1 && s.images[0] === id ? s : { ...EMPTY, images: [id] })), []);
  const clearSelection = useCallback(() => setSelection(EMPTY), []);
  const selectAll = useCallback(
    () => setSelection({ runs: runs.map((r) => r.id), overlays: overlays.filter((o) => o.page === page).map((o) => o.id), images: images.map((i) => i.id) }),
    [runs, overlays, images, page],
  );

  // ---------- edits ----------
  const patchEdits = useCallback((ids: string[], patch: (id: string, cur: ItemEdit) => Partial<ItemEdit>, record = true) => {
    if (!ids.length) return;
    if (record) remember();
    setEdits((prev) => {
      const next = { ...prev };
      for (const id of ids) next[id] = { ...(prev[id] ?? {}), ...patch(id, prev[id] ?? {}) };
      return next;
    });
  }, [remember]);

  /** Move runs by a viewport-space delta (points, y down); converted to PDF space, any fraction of a point. */
  const moveRuns = useCallback((ids: string[], dxv: number, dyv: number, base?: Record<string, ItemEdit>, record = true) => {
    const vp = viewportsRef.current.get(page);
    if (!vp) return;
    const [ax, ay] = vp.convertToPdfPoint(0, 0);
    const [bx, by] = vp.convertToPdfPoint(dxv, dyv);
    patchEdits(ids, (id, cur) => {
      const from = base ? base[id] ?? {} : cur;
      return { dx: (from.dx ?? 0) + (bx - ax), dy: (from.dy ?? 0) + (by - ay) };
    }, record);
  }, [page, patchEdits]);

  const moveOverlays = useCallback((ids: number[], dxv: number, dyv: number) => {
    setOverlays((prev) => prev.map((o) => (ids.includes(o.id)
      ? { ...o, fx: Math.min(1 - o.fw, Math.max(0, o.fx + dxv / pageSize.w)), fy: Math.min(1 - o.fh, Math.max(0, o.fy + dyv / pageSize.h)) }
      : o)));
  }, [pageSize]);

  /** Put a picture at `box` (viewport points). History is the caller's: TransformBox's onStart calls `remember`. */
  const setImageBox = useCallback((id: string, box: Box) => {
    const vp = viewportsRef.current.get(page);
    const img = imagesRef.current.get(page)?.find((i) => i.id === id);
    if (vp && img) setImageEdits((prev) => ({ ...prev, [id]: { m: matrixForBox(img.m, vp.transform as Mat, box) } }));
  }, [page]);
  const resetImages = useCallback((ids: string[]) => {
    remember();
    setImageEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !ids.includes(k))));
  }, [remember]);

  /** Arrow-key nudge of the whole selection, in points. */
  const nudge = useCallback((dxv: number, dyv: number) => {
    remember();
    moveRuns(selection.runs, dxv, dyv, undefined, false);
    moveOverlays(selection.overlays, dxv, dyv);
    for (const i of images) if (i.selected) setImageBox(i.id, { ...i.box, cx: i.box.cx + dxv, cy: i.box.cy + dyv });
  }, [remember, moveRuns, moveOverlays, selection, images, setImageBox]);

  const deleteSelection = useCallback(() => {
    if (!selection.runs.length && !selection.overlays.length && !selection.images.length) return;
    remember();
    setImageEdits((prev) => ({ ...prev, ...Object.fromEntries(selection.images.map((id) => [id, { deleted: true }])) }));
    setEdits((prev) => ({ ...prev, ...Object.fromEntries(selection.runs.map((id) => [id, { ...(prev[id] ?? {}), text: '' }])) }));
    setOverlays((prev) => prev.filter((o) => !selection.overlays.includes(o.id)));
    setSelection(EMPTY);
    setEditing(undefined);
  }, [remember, selection]);

  /** Take pictures out of the page. */
  const deleteImages = useCallback((ids: string[]) => {
    remember();
    setImageEdits((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, { deleted: true }])) }));
    setSelection(EMPTY);
  }, [remember]);

  /** Forget every change to these runs (they show the original again). */
  const resetRuns = useCallback((ids: string[]) => {
    remember();
    setEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !ids.includes(k))));
  }, [remember]);

  // ---------- inline typing ----------
  const beginEdit = useCallback((id: string, caret?: { x: number; y: number }) => {
    const run = runById(id);
    if (!run) return;
    setSelection({ ...EMPTY, runs: [id] });
    setEditing({ id, draft: run.text, caret });
  }, [runById]);
  const setDraft = useCallback((draft: string) => setEditing((e) => (e ? { ...e, draft } : e)), []);
  const cancelEdit = useCallback(() => setEditing(undefined), []);

  const choiceFor = useCallback((item: TextRunItem) => edits[item.id]?.font ?? fontChoices.get(item.fontId), [edits, fontChoices]);

  /** Commit typed text; asks first when the PDF's font lacks a glyph (or can't shape it) and nothing was chosen. */
  const commitEdit = useCallback((text?: string) => {
    const cur = editing;
    setEditing(undefined);
    if (!cur) return;
    const run = runById(cur.id);
    const next = (text ?? cur.draft).normalize('NFC');
    if (!run || next === run.text) return;
    const analysis = analysesRef.current.get(run.item.page)!;
    const missing = missingGlyphs(analysis, cur.id, next);
    if (missing.length && !choiceFor(run.item)) {
      const model = [...analysis.fonts.values()].find((m) => m.id === run.item.fontId)!;
      setConsent({ id: cur.id, text: next, original: run.item.text, model, missing, cssFamily: run.cssFamily });
      void planFont(model, src, undefined, next).then((plan) => setConsent((c) => (c && c.id === cur.id ? { ...c, plan } : c)));
      return;
    }
    patchEdits([cur.id], () => ({ text: next }));
  }, [editing, runById, choiceFor, patchEdits, src]);

  /** Answer the consent dialog: a choice (and whether it applies to every edit in that font), or null to cancel. */
  const resolveConsent = useCallback((choice: FontChoice | null, applyToFont: boolean) => {
    const c = consent;
    setConsent(undefined);
    if (!c || !choice) return;
    if (applyToFont) setFontChoices((m) => new Map(m).set(c.model.id, choice));
    patchEdits([c.id], () => (applyToFont ? { text: c.text } : { text: c.text, font: choice }));
  }, [consent, patchEdits]);

  /** Rank every bundled open font for the consent dialog's picker (loads the font files on demand). */
  const loadRanking = useCallback(async () => {
    const c = consent;
    if (!c || c.ranked) return;
    const plan = c.plan ?? (await planFont(c.model, src, undefined, c.text));
    const original = plan.lookalike ? (ch: string) => plan.lookalike!.originals.get(ch)?.outline ?? null : null;
    const ranked = await rankOpenFonts(c.model, original, src, c.text);
    setConsent((cur) => (cur && cur.id === c.id ? { ...cur, plan, ranked } : cur));
  }, [consent, src]);

  // ---------- inspector ----------
  const selectedRuns = useMemo(() => runs.filter((r) => r.selected), [runs]);
  const inspector: InspectorValues | null = useMemo(() => {
    if (!selectedRuns.length) return null;
    const r = selectedRuns;
    const tier = same(r.map((x) => x.tier ?? 'native'));
    const embedded = r.every((x) => [...(analysesRef.current.get(x.item.page)?.fonts.values() ?? [])].find((m) => m.id === x.item.fontId)?.program);
    const status: InspectorValues['fontStatus'] =
      tier === undefined ? 'mixed' : tier !== 'native' ? tier : r.some((x) => x.missing.length) ? 'missing' : embedded ? 'embedded' : 'standard';
    const label = r[0].tierLabel ?? '';
    const notes: Record<InspectorValues['fontStatus'], string> = {
      embedded: 'embedded font, all glyphs present', standard: 'standard font, drawn by the viewer',
      missing: 'some typed characters are not in this font', lookalike: `look-alike font: ${label}`,
      metric: `metric-compatible substitute for missing characters: ${label}`, open: `open font for missing characters: ${label}`,
      native: 'embedded font', mixed: 'mixed fonts',
    };
    return {
      count: r.length, fontName: same(r.map((x) => x.item.fontName)), fontStatus: status, fontNote: notes[status],
      pickedFamily: same(r.map((x) => (x.edit?.font?.kind === 'open' && x.edit.font.whole ? x.edit.font.family : ''))) || undefined,
      size: same(r.map((x) => Math.round(x.size * 100) / 100)),
      color: same(r.map((x) => x.color.toLowerCase())),
      opacity: same(r.map((x) => x.opacity)),
      letterSpacing: same(r.map((x) => Math.round(x.letterSpacing * 100) / 100)),
      lineHeight: null,
      align: same(r.map((x) => x.edit?.align ?? 'left')),
      bold: same(r.map((x) => x.bold)), italic: same(r.map((x) => x.italic)),
      underline: same(r.map((x) => !!x.edit?.underline)), strike: same(r.map((x) => !!x.edit?.strike)),
      x: Math.round(r[0].x * 100) / 100, y: Math.round(r[0].y * 100) / 100,
    };
  }, [selectedRuns]);

  /** Apply inspector changes to every selected run; written to the content stream on preview and export. */
  const setInspector = useCallback((patch: InspectorPatch, record = true) => {
    const ids = selectedRuns.map((r) => r.id);
    if (!ids.length) return;
    if (patch.x !== undefined || patch.y !== undefined) {
      const lead = selectedRuns[0];
      moveRuns(ids, (patch.x ?? lead.x) - lead.x, (patch.y ?? lead.y) - lead.y, undefined, record);
      return;
    }
    const { family, ...style } = patch;
    patchEdits(ids, () => ({
      ...style,
      ...(family !== undefined ? { font: family ? { kind: 'open' as const, family, whole: true } : undefined } : {}),
    }), record);
  }, [selectedRuns, moveRuns, patchEdits]);

  // ---------- overlays ----------
  const addOverlay = useCallback((kind: OverlayKind, extra: Partial<OverlayElement> = {}) => {
    remember();
    const next: OverlayElement = {
      id: nextOverlayId++, page, kind, fx: 0.14, fy: 0.2,
      fw: kind === 'text' ? 0.36 : 0.28, fh: kind === 'text' ? 0.05 : 0.04,
      text: kind === 'text' ? 'New text' : undefined, size: 14,
      color: kind === 'mark' ? '#ffdc1a' : kind === 'white' ? '#ffffff' : '#15171c', fontFamily: 'sans-serif',
      ...extra,
    };
    setOverlays((prev) => [...prev, next]);
    setSelection({ ...EMPTY, overlays: [next.id] });
  }, [page, remember]);
  const updateOverlay = useCallback((id: number, patch: Partial<OverlayElement>) => {
    setOverlays((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  }, []);
  const removeOverlay = useCallback((id: number) => {
    remember();
    setOverlays((prev) => prev.filter((o) => o.id !== id));
    setSelection(EMPTY);
  }, [remember]);

  const handleImageUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const encoded = await readImageAsPng(file);
      const fw = 0.28;
      addOverlay('image', {
        fw, fh: Math.min(0.6, Math.max(0.05, fw * (encoded.height / encoded.width) * (pageSize.w / pageSize.h))),
        img: { url: trackUrl(encoded.url), png: encoded.png },
      });
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const insertSignature = (sig: SignatureResult) => {
    const fw = 0.26;
    const url = trackUrl(URL.createObjectURL(new Blob([sig.png as BlobPart], { type: 'image/png' })));
    addOverlay('image', {
      fx: 0.56, fy: 0.74, fw, fh: Math.min(0.35, Math.max(0.04, fw * sig.aspect * (pageSize.w / pageSize.h))),
      img: { url, png: sig.png }, isSignature: true,
    });
    setSigOpen(false);
  };

  // ---------- pointer interactions (mouse, pen and touch alike) ----------
  const ptPerPx = () => {
    const rect = boxRef.current?.getBoundingClientRect();
    return rect && rect.width ? pageSize.w / rect.width : 1;
  };

  /**
   * A finger on an unselected run: it may be the start of a scroll, so nothing happens yet. A tap selects,
   * a long-press selects and types; moving or the browser taking over the pan (pointercancel) does neither.
   */
  const pressRun = useCallback((id: string, start: { x: number; y: number }) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', done);
    };
    const move = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) >= DRAG_SLOP_PX * 2) done(); };
    const up = () => { done(); selectRun(id); };
    const timer = setTimeout(() => { done(); beginEdit(id, start); }, LONG_PRESS_MS);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', done);
  }, [selectRun, beginEdit]);

  /**
   * Press on a run. Mouse: click types (caret where clicked), drag moves. Touch/pen: tap selects; long-press, or
   * tapping an already-selected run, types; drag moves the selection. Shift/⌘/Ctrl toggles multi-selection.
   */
  const runPointerDown = useCallback((e: ReactPointerEvent, id: string) => {
    if (editing?.id === id) return;
    e.stopPropagation();
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const wasSelected = selection.runs.includes(id);
    const touch = e.pointerType !== 'mouse';
    const start = { x: e.clientX, y: e.clientY };
    if (touch && !wasSelected && !additive) return pressRun(id, start);
    if (!wasSelected || additive) selectRun(id, additive);
    if (additive) return;
    const ids = wasSelected ? selection.runs : [id];
    const base = { ...stateRef.current.edits };
    const k = ptPerPx();
    let dragging = false;
    let fired = false;
    const timer = touch ? setTimeout(() => { if (!dragging) { fired = true; beginEdit(id, start); } }, LONG_PRESS_MS) : undefined;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (!dragging && Math.hypot(dx, dy) < DRAG_SLOP_PX) return;
      if (!dragging) { dragging = true; clearTimeout(timer); remember(); }
      moveRuns(ids, dx * k, dy * k, base, false);
    };
    const up = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!dragging && !fired && (!touch || wasSelected)) beginEdit(id, start);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [editing, selection, selectRun, pressRun, beginEdit, remember, moveRuns, pageSize]);

  /**
   * A drag on a selected run's transform box. Returns the updater for the boxes it reports: the border moves the
   * selection, a corner scales each run's font size with its own opposite corner held in place.
   */
  const startRunTransform = useCallback((id: string) => {
    const vp = viewportsRef.current.get(page);
    const lead = runById(id);
    if (!vp || !lead) return undefined;
    const ids = selection.runs.includes(id) ? selection.runs : [id];
    const from = runs.filter((r) => ids.includes(r.id));
    const base = { ...stateRef.current.edits };
    const k = scale;
    const w0 = lead.width * k;
    const c = rotate(w0 / 2, (-(lead.ascent + lead.descent) / 2) * k, lead.angle);
    const centre = { x: lead.x * k + c.x, y: lead.y * k + c.y };
    const [ox, oy] = vp.convertToPdfPoint(0, 0);
    remember();
    return (box: Box, info: TransformInfo) => {
      const s = info.kind === 'size' ? box.w / w0 : 1;
      patchEdits(ids, (rid) => {
        const r = from.find((x) => x.id === rid);
        if (!r) return {};
        let shift = { x: (box.cx - centre.x) / k, y: (box.cy - centre.y) / k };
        if (info.kind === 'size') {
          const { sx, sy } = handleSigns(info.handle!);
          shift = rotate((1 - s) * (sx < 0 ? r.width : 0), (1 - s) * (sy < 0 ? -r.descent : -r.ascent), r.angle);
        }
        const [px, py] = vp.convertToPdfPoint(shift.x, shift.y);
        return {
          dx: (base[rid]?.dx ?? 0) + px - ox,
          dy: (base[rid]?.dy ?? 0) + py - oy,
          ...(info.kind === 'size' ? { size: Math.round(r.size * s * 100) / 100 } : {}),
        };
      }, false);
    };
  }, [page, runById, runs, selection, scale, remember, patchEdits]);

  /** Where the press began: a drag that ends on blank page also fires a click there, which must not count. */
  const blankPress = useRef(false);
  const isBlank = (e: { target: EventTarget; currentTarget: EventTarget }) => e.target === e.currentTarget || !!(e.target as HTMLElement).dataset.page;
  const canvasPointerDown = useCallback((e: ReactPointerEvent) => { blankPress.current = isBlank(e); }, []);
  /** Click (or tap) on empty page: the Text tool drops a text box there; otherwise the selection clears. */
  const canvasClick = useCallback((e: ReactMouseEvent) => {
    if (!blankPress.current || !isBlank(e)) return;
    if (tool === 'text') {
      const rect = boxRef.current?.getBoundingClientRect();
      if (rect) addOverlay('text', { fx: (e.clientX - rect.left) / rect.width, fy: (e.clientY - rect.top) / rect.height });
      setTool('select');
      return;
    }
    clearSelection();
  }, [tool, addOverlay, clearSelection]);

  // ---------- keyboard ----------
  /** Window keydown: V/T tools, ⌘Z / ⇧⌘Z / Ctrl+Y, Delete, arrows nudge 1 pt (⇧ 10 pt), ⌘A, Enter types, Esc. */
  const handleKey = useCallback((e: KeyboardEvent): boolean => {
    if (isTyping(e.target) || consent || sigOpen) return false;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { if (e.shiftKey) redo(); else undo(); }
    else if (mod && k === 'y') redo();
    else if (mod && k === 'a') selectAll();
    else if (!mod && k === 'v') setTool('select');
    else if (!mod && k === 't') setTool('text');
    else if (k === 'delete' || k === 'backspace') deleteSelection();
    else if (k === 'escape') { clearSelection(); setTool('select'); }
    else if (k === 'enter' && selection.runs.length === 1) beginEdit(selection.runs[0]);
    else if (k.startsWith('arrow') && (selection.runs.length || selection.overlays.length || selection.images.length)) {
      const step = e.shiftKey ? 10 : 1;
      nudge(k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0, k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0);
    } else return false;
    e.preventDefault();
    return true;
  }, [consent, sigOpen, redo, undo, selectAll, deleteSelection, clearSelection, selection, beginEdit, nudge]);

  // ---------- export ----------
  const activeEdits = useMemo(() => {
    const out = new Map<string, ItemEdit>();
    for (const [id, e] of Object.entries(effectiveEdits)) {
      const item = analysesRef.current.get(pageOf(id))?.items.find((i) => i.id === id);
      if (item && editChanges(item, e)) out.set(id, e);
    }
    return out;
  }, [effectiveEdits]);
  const totalChanges = activeEdits.size + overlays.length + Object.keys(imageEdits).length;

  const save = async () => {
    setBusy(true);
    onError(undefined);
    try {
      const overlayInputs: InPlaceOverlay[] = overlays.map((o) => ({
        page: o.page, kind: o.kind === 'image' ? 'image' : o.kind === 'text' ? 'text' : 'rect',
        fx: o.fx, fy: o.fy, fw: o.fw, fh: o.fh, rot: o.rot, text: o.text, size: o.size,
        color: o.kind === 'white' ? [1, 1, 1] : hexToRgbTuple(o.color ?? (o.kind === 'mark' ? '#ffdc1a' : '#15171c')),
        opacity: o.kind === 'mark' ? 0.38 : 1, bold: o.bold, italic: o.italic, fontFamily: o.fontFamily, png: o.img?.png,
      }));
      const { bytes, outcomes } = await applyInPlaceEdits(pdf.bytes, pdf.doc, activeEdits, overlayInputs, {
        src, choices: fontChoices, probes: probesRef.current,
      }, new Map(Object.entries(imageEdits)));
      const blocked = outcomes.filter((o) => o.result === 'unavailable');
      if (blocked.length) {
        throw new Error(`No font could draw ${[...new Set(blocked.flatMap((o) => o.missing))].join(' ')}; ${blocked.length} line(s) were not changed.`);
      }
      const subs = outcomes.filter((o) => 'tier' in o && o.tier !== 'native').length;
      const outName = `${baseName(pdf.file.name)}-edited.pdf`;
      download(bytes, outName);
      onDone(`${totalChanges} change${totalChanges === 1 ? '' : 's'} written into the PDF${subs ? ` · ${subs} line${subs === 1 ? '' : 's'} with a substitute font` : ''} · ${formatBytes(bytes.length)} · ${outName}`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ---------- misc ----------
  // the phone and desktop layouts mount the page box in different places, so observe it again when they swap
  const compact = useCompact();
  useEffect(() => {
    if (!boxRef.current) return;
    const ro = new ResizeObserver(([entry]) => entry && setBoxW(entry.contentRect.width));
    ro.observe(boxRef.current);
    return () => ro.disconnect();
  }, [pageUrl, compact]);

  useEffect(() => () => objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const setPage = useCallback((n: number) => {
    const next = Math.max(1, Math.min(pdf.count, n));
    setEditing(undefined);
    setSelection(EMPTY);
    setPageUrl(originalUrlsRef.current.get(next));
    setPageState(next);
  }, [pdf.count]);

  const editedPages = useMemo(
    () => new Set([...activeEdits.keys(), ...Object.keys(imageEdits)].map(pageOf).concat(overlays.map((o) => o.page))),
    [activeEdits, imageEdits, overlays],
  );

  return {
    // page & canvas
    boxRef, fileInputRef, page, setPage, pageCount: pdf.count, editedPages, pageUrl, pageSize, scale, loadingPage, rendering,
    // content
    runs, overlays: overlays.filter((o) => o.page === page),
    images, selectImage, setImageBox, resetImages, deleteImages,
    // selection & tools
    selection, selectRun, selectOverlay, clearSelection, selectAll, tool, setTool,
    // inline typing
    editing, beginEdit, setDraft, commitEdit, cancelEdit,
    // inspector
    inspector, setInspector, remember, deleteSelection, resetRuns, nudge,
    // pointer + keyboard
    runPointerDown, startRunTransform, canvasPointerDown, canvasClick, handleKey,
    // overlays
    addOverlay, updateOverlay, removeOverlay, handleImageUpload, insertSignature, sigOpen, setSigOpen,
    selectedOverlay: selection.overlays.length === 1 ? overlays.find((o) => o.id === selection.overlays[0]) : undefined,
    // make room
    roomStatus: (id: number) => room.status.get(id), pageRotated: !!((viewportsRef.current.get(page)?.rotation ?? 0) % 360),
    // history
    undo, redo, canUndo: past.length > 0, canRedo: future.length > 0,
    // fonts
    consent, resolveConsent, loadRanking, src,
    substituteRuns: Object.values(tiers).filter((t) => t.tier !== 'native').length,
    unsupportedOverlay: [...new Set(overlays.flatMap((o) => (o.kind === 'text' ? unsupportedChars(o.text ?? '') : [])))],
    // export
    busy, save, totalChanges,
  };
}

export type InlinePdfEditor = ReturnType<typeof useInlinePdfEditor>;
