// True image editing: find where a page's content paints its pictures, then move or delete those paint operators
// in the stream itself (never cover them). Pure: no DOM.
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFContext, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';

import { latin1, fmtNum, parseContent, type ContentOp, type PdfValue } from './pdfContent.ts';
import { streamBytes } from './pdfFonts.ts';
import { apply, dropOrphans, invert, mul, reach, readPageContent, replacePageContent, type Mat } from './pdfTextEdit.ts';
import type { Box } from './transform.ts';

export interface Clip { path: Uint8Array; ctm: Mat; evenOdd: boolean }

export interface PageImage {
  /** `p<page>-img<k>`, k = order of the page-level image paints. Text rewrites add none, so ids survive them. */
  id: string;
  page: number;
  /** op index of the paint in the analysis */
  index: number;
  kind: 'xobject' | 'form' | 'inline';
  /** XObject resource name */
  name?: string;
  /** CTM at the page-level Do/BI */
  ctm: Mat;
  /** form-internal cm × form /Matrix; identity otherwise */
  inner: Mat;
  /** image unit square → page user space */
  m: Mat;
  /** clipping paths in force at the paint */
  clips: Clip[];
  /** graphics-state and fill-colour operators in force (needed when the paint is lifted out of place) */
  replay: Uint8Array[];
  /** false when the picture is skewed or degenerate, or its clip can't travel with it (text or flattened clip) */
  movable: boolean;
}

export interface PageImageAnalysis { page: number; content: Uint8Array; ops: ContentOp[]; images: PageImage[] }
export interface ImageEdit { m?: Mat; deleted?: boolean }

const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
const PATH = new Set(['m', 'l', 'c', 'v', 'y', 'h', 're']);
const PAINT = new Set(['n', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'S', 's']);
const REPLAY = new Set(['gs', 'g', 'rg', 'k', 'cs', 'sc', 'scn']);
const SHOW = new Set(['Tj', 'TJ', "'", '"', 'sh']);

const get = (ctx: PDFContext, o: PDFObject | undefined) => (o instanceof PDFRef ? ctx.lookup(o) : o);
const nameArg = (v: PdfValue | undefined) => (v && typeof v === 'object' && !Array.isArray(v) && v.type === 'name' ? v.name : undefined);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function xobject(ctx: PDFContext, resources: PDFDict | undefined, name: string): PDFStream | undefined {
  const dict = get(ctx, resources?.get(PDFName.of('XObject')));
  const x = dict instanceof PDFDict ? get(ctx, dict.get(PDFName.of(name))) : undefined;
  return x instanceof PDFStream ? x : undefined;
}
const subtype = (x: PDFStream) => x.dict.get(PDFName.of('Subtype'))?.toString();

/** A form that paints exactly one picture and nothing else: the matrix from the picture to the form's caller. */
function singleImageForm(ctx: PDFContext, form: PDFStream, parent: PDFDict | undefined): Mat | undefined {
  const own = get(ctx, form.dict.get(PDFName.of('Resources')));
  const res = own instanceof PDFDict ? own : parent;
  let ctm = IDENTITY, found: Mat | undefined, painted = 0;
  const stack: Mat[] = [];
  for (const { op, args } of parseContent(streamBytes(form) ?? new Uint8Array())) {
    if (op === 'q') stack.push(ctm);
    else if (op === 'Q') ctm = stack.pop() ?? ctm;
    else if (op === 'cm') ctm = mul(args as Mat, ctm);
    else if (SHOW.has(op) || (PAINT.has(op) && op !== 'n')) return undefined;
    else if (op === 'BI' || op === 'Do') {
      if (op === 'Do') {
        const x = xobject(ctx, res, nameArg(args[0]) ?? '');
        if (!x || subtype(x) !== '/Image') return undefined;
      }
      painted++;
      found = ctm;
    }
  }
  if (painted !== 1) return undefined;
  const mx = get(ctx, form.dict.get(PDFName.of('Matrix')));
  const matrix = mx instanceof PDFArray ? (mx.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0)) as Mat) : IDENTITY;
  return mul(found!, matrix);
}

function squareToEdges(m: Mat) {
  const [ax, ay, bx, by] = m;
  const lu = Math.hypot(ax, ay), lv = Math.hypot(bx, by);
  return lu * lv > 1 && Math.abs(ax * bx + ay * by) < 1e-3 * lu * lv;
}

/** Every picture the page content itself paints (images, inline images, forms holding one image). */
export function analyzePageImages(doc: PDFDocument, pageIndex: number): PageImageAnalysis {
  const ctx = doc.context;
  const page = doc.getPage(pageIndex);
  const content = readPageContent(ctx, page);
  const ops = parseContent(content);
  const resources = page.node.Resources();
  const images: PageImage[] = [];
  let state = { ctm: IDENTITY, clips: [] as Clip[], replay: [] as Uint8Array[], tr: 0, textClip: false };
  /** glyphs shown in a clipping render mode (4–7): they become the clip at ET */
  let clipText = false;
  const stack: (typeof state)[] = [];
  let path: Uint8Array[] = [];
  let clip: 'W' | 'W*' | undefined;

  ops.forEach(({ op, args, start, end }, index) => {
    const bytes = () => concat([content.subarray(start, end), latin1('\n')]);
    if (op === 'q') stack.push(state);
    else if (op === 'Q') state = stack.pop() ?? state;
    else if (op === 'cm') state = { ...state, ctm: mul(args as Mat, state.ctm) };
    else if (op === 'Tr') state = { ...state, tr: args[0] as number };
    else if (op !== 'sh' && SHOW.has(op)) clipText ||= state.tr >= 4;
    else if (op === 'ET') { if (clipText) state = { ...state, textClip: true }; clipText = false; }
    else if (PATH.has(op)) path.push(bytes());
    else if (op === 'W' || op === 'W*') clip = op;
    else if (PAINT.has(op)) {
      if (clip) state = { ...state, clips: [...state.clips, { path: concat(path), ctm: state.ctm, evenOdd: clip === 'W*' }] };
      path = [];
      clip = undefined;
    } else if (REPLAY.has(op)) state = { ...state, replay: [...state.replay, bytes()] };
    else if (op === 'Do' || op === 'BI') {
      let kind: PageImage['kind'] = 'inline', name: string | undefined, inner: Mat = IDENTITY;
      if (op === 'Do') {
        name = nameArg(args[0]);
        const x = xobject(ctx, resources, name ?? '');
        if (!x) return;
        if (subtype(x) === '/Image') kind = 'xobject';
        else {
          const m = subtype(x) === '/Form' ? singleImageForm(ctx, x, resources) : undefined;
          if (!m) return;
          kind = 'form';
          inner = m;
        }
      }
      const m = mul(inner, state.ctm);
      images.push({ id: `p${pageIndex + 1}-img${images.length}`, page: pageIndex + 1, index, kind, name, ctm: state.ctm, inner, m, clips: state.clips, replay: state.replay,
        // a text clip can't be repeated elsewhere, and a flattened clip matrix can't be inverted
        movable: squareToEdges(m) && !state.textClip && state.clips.every((c) => Math.abs(c.ctm[0] * c.ctm[3] - c.ctm[1] * c.ctm[2]) > 1e-8),
      });
    }
  });
  return { page: pageIndex + 1, content, ops, images };
}

/** The picture's box on screen: `view` is the pdf.js viewport transform (user space → viewport, y down). */
export function imageBox(m: Mat, view: Mat): Box {
  const v = mul(m, view);
  const [cx, cy] = apply(v, 0.5, 0.5);
  return { cx, cy, w: Math.hypot(v[0], v[1]), h: Math.hypot(v[2], v[3]), rot: (Math.atan2(v[1], v[0]) * 180) / Math.PI };
}

/** Back from a screen box to a user-space matrix, keeping any mirroring the original matrix `m` had. */
export function matrixForBox(m: Mat, view: Mat, box: Box): Mat {
  const v = mul(m, view);
  const s = Math.sign(v[0] * v[3] - v[1] * v[2]) || 1;
  const r = (box.rot * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
  const ux = box.w * c, uy = box.w * sn, vx = -s * box.h * sn, vy = s * box.h * c;
  return mul([ux, uy, vx, vy, box.cx - (ux + vx) / 2, box.cy - (uy + vy) / 2], invert(view));
}

const cm = (m: Mat) => latin1(`${m.map(fmtNum).join(' ')} cm\n`);

/** Rewrite the page's content for the edited pictures; returns how many were changed. */
export function rewritePageImages(doc: PDFDocument, a: PageImageAnalysis, edits: Map<string, ImageEdit>, orphans?: PDFRef[]): number {
  const replaced = new Map<number, Uint8Array>();
  /** clipped pictures that moved: their clip travels with them, so they are repainted after everything else */
  const lifted: Uint8Array[] = [];
  const deleted: PageImage[] = [];
  for (const img of a.images) {
    const edit = edits.get(img.id);
    if (!edit || (!edit.deleted && !edit.m)) continue;
    const range = a.ops[img.index];
    // bytes, never a string: inline image data is binary
    const op = a.content.subarray(range.start, range.end);
    if (edit.deleted) {
      deleted.push(img);
      replaced.set(img.index, latin1('\n'));
      continue;
    }
    if (!img.movable) continue;
    const target = mul(invert(img.inner), edit.m!);
    if (!img.clips.length) {
      replaced.set(img.index, concat([latin1('q '), cm(mul(target, invert(img.ctm))), op, latin1('\nQ')]));
      continue;
    }
    replaced.set(img.index, latin1('\n'));
    const shift = mul(invert(img.m), edit.m!);
    const parts: Uint8Array[] = [latin1('q\n')];
    let cur = IDENTITY;
    for (const clip of img.clips) {
      const next = mul(clip.ctm, shift);
      parts.push(cm(mul(next, invert(cur))), clip.path, latin1(clip.evenOdd ? 'W* n\n' : 'W n\n'));
      cur = next;
    }
    parts.push(...img.replay, cm(mul(target, invert(cur))), op, latin1('\nQ\n'));
    lifted.push(concat(parts));
  }
  if (!replaced.size) return 0;

  let pieces: Uint8Array[] = [];
  let at = 0;
  for (const index of [...replaced.keys()].sort((p, q) => p - q)) {
    const range = a.ops[index];
    pieces.push(a.content.subarray(at, range.start), replaced.get(index)!);
    at = range.end;
  }
  pieces.push(a.content.subarray(at));
  if (lifted.length) {
    // the old content is boxed in q…Q (balancing any strays) so the repaints start from the page's default state
    let depth = 0, low = 0;
    for (const { op } of a.ops) { depth += op === 'q' ? 1 : op === 'Q' ? -1 : 0; low = Math.min(low, depth); }
    pieces = [latin1('q\n'.repeat(1 - low)), ...pieces, latin1(`\n${'Q\n'.repeat(1 + depth - low)}`), ...lifted];
  }

  const candidates = removeUnused(doc, a, deleted);
  replacePageContent(doc, a.page - 1, concat(pieces), candidates);
  if (orphans) orphans.push(...candidates);
  else dropOrphans(doc, candidates);
  return replaced.size;
}

/** Names drawn by forms that have no /Resources of their own, and so look them up in the page's. */
function borrowedNames(ctx: PDFContext, xo: PDFDict, only?: Set<string>): Set<string> {
  const names = new Set<string>(), seen = new Set<string>();
  // repeat until no new name turns up: a form that draws a resource-less form that draws the picture still counts
  for (let more = true; more;) {
    more = false;
    for (const [key, value] of xo.entries()) {
      const k = key.decodeText();
      if (seen.has(k) || (only && !only.has(k) && !names.has(k))) continue;
      seen.add(k);
      const form = get(ctx, value);
      if (!(form instanceof PDFStream) || subtype(form) !== '/Form' || form.dict.get(PDFName.of('Resources'))) continue;
      for (const { op, args } of parseContent(streamBytes(form) ?? new Uint8Array())) if (op === 'Do') { const n = nameArg(args[0]) ?? ''; if (!names.has(n)) { names.add(n); more = true; } }
    }
  }
  return names;
}

/** Take deleted pictures out of this page's resources (copy-on-write: other pages may share the dictionaries). */
function removeUnused(doc: PDFDocument, a: PageImageAnalysis, deleted: PageImage[]): PDFRef[] {
  const ctx = doc.context;
  const gone = new Set(deleted);
  const names = new Set(deleted.map((i) => i.name).filter((n): n is string => !!n && !a.images.some((o) => o.name === n && !gone.has(o))));
  const node = doc.getPage(a.page - 1).node;
  const res = node.Resources();
  if (!names.size || !res) return [];
  const refs: PDFRef[] = [];
  const note = (o: PDFObject | undefined) => { if (o instanceof PDFRef) refs.push(o); };
  const xo = get(ctx, res.get(PDFName.of('XObject')));
  if (!(xo instanceof PDFDict)) return [];
  // still drawn through such a form: the picture is in use, so it stays
  for (const name of borrowedNames(ctx, xo)) names.delete(name);
  if (!names.size) return [];
  note(node.get(PDFName.of('Resources')));
  note(res.get(PDFName.of('XObject')));
  // other pages may share this XObject dictionary: a name none of them draws goes from the shared dict too,
  // or the dictionary would keep the picture alive
  const drawn = new Set<string>();
  for (const p of doc.getPages()) {
    if (p.node === node || get(ctx, p.node.Resources()?.get(PDFName.of('XObject'))) !== xo) continue;
    for (const { op, args } of parseContent(readPageContent(ctx, p))) if (op === 'Do') drawn.add(nameArg(args[0]) ?? '');
  }
  // a form those pages draw may itself draw a name through the shared dictionary
  for (const name of borrowedNames(ctx, xo, new Set(drawn))) drawn.add(name);
  const ownRes = res.clone(ctx), ownXo = xo.clone(ctx);
  for (const name of names) {
    // everything it reaches too (a form's inner picture, /SMask, /Mask); dropOrphans keeps what others still use
    reach(ctx, ownXo.get(PDFName.of(name)), refs);
    ownXo.delete(PDFName.of(name));
    if (!drawn.has(name)) xo.delete(PDFName.of(name));
  }
  ownRes.set(PDFName.of('XObject'), ownXo);
  node.set(PDFName.of('Resources'), ownRes);
  return refs;
}

/** Apply picture edits (keyed by image id) against the page content as it is now. */
export function applyImageEdits(doc: PDFDocument, edits: Map<string, ImageEdit>): number {
  const pages = new Set([...edits.keys()].map((id) => Number(/^p(\d+)-/.exec(id)?.[1] ?? 0)));
  const orphans: PDFRef[] = [];
  let changed = 0;
  for (const page of pages) {
    if (page < 1 || page > doc.getPageCount()) continue;
    changed += rewritePageImages(doc, analyzePageImages(doc, page - 1), edits, orphans);
  }
  dropOrphans(doc, orphans);
  return changed;
}
