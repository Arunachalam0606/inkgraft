import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import type { LoadedPdf } from '../components/pages';

import type { PDFDocument } from '@cantoo/pdf-lib';
import type { PageViewport } from 'pdfjs-dist';

import { load, unsupportedChars } from '../lib/ops';
import { baseName, download, formatBytes, renderPage } from '../lib/pdf';
import {
  applyInPlaceEdits,
  buildDocxFromDocument,
  buildPdfFromDocument,
  extractDocumentPages,
  hexToRgbTuple,
  type DocBlock,
  type DocPage,
  type ExtractedTextItem,
  type FontFamilyKind,
  type InPlaceOverlay,
} from '../lib/pdfEdit';
import { analyzePageText, type ItemEdit, type TextRunItem } from '../lib/pdfTextEdit';

export type EditorMode = 'in-place' | 'document';
export type OverlayKind = 'text' | 'white' | 'mark' | 'image';

export interface OverlayElement {
  id: number;
  page: number;
  kind: OverlayKind;
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  text?: string;
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  fontFamily?: FontFamilyKind;
  img?: { url: string; png: Uint8Array };
  isSignature?: boolean;
}

export interface OriginalItemMeta {
  fontSize: number;
  bold: boolean;
  italic: boolean;
  fontFamily: FontFamilyKind;
  color: string;
}

/** A content-stream text line as a box in viewport fractions (what the page editor draws). */
const runToExtracted = (it: TextRunItem, vp: PageViewport): ExtractedTextItem => {
  const [ox, oy] = it.origin;
  const corners = [[0, it.ascent], [it.width, it.ascent], [0, it.descent], [it.width, it.descent]].map(([a, b]) =>
    vp.convertToViewportPoint(ox + it.dir[0] * a + it.up[0] * b, oy + it.dir[1] * a + it.up[1] * b),
  );
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const h = Math.max(...ys) - top;
  const [, baseY] = vp.convertToViewportPoint(ox, oy);
  const box = { fx: left / vp.width, fy: top / vp.height, fw: (Math.max(...xs) - left) / vp.width, fh: h / vp.height };
  return {
    id: it.id, page: it.page, originalText: it.text, text: it.text, fontSize: Number(it.size.toFixed(2)),
    bold: it.bold, italic: it.italic, fontFamily: it.mono ? 'monospace' : it.serif ? 'serif' : 'sans-serif',
    color: it.color, baselineRatio: h ? (baseY - top) / h : 0.8, deleted: false,
    ...box, origFx: box.fx, origFy: box.fy, origFw: box.fw, origFh: box.fh,
  };
};

export type EditorSelection =
  | { source: 'extracted'; id: string }
  | { source: 'overlay'; id: number };

export interface SignatureResult {
  png: Uint8Array;
  url: string;
  aspect: number;
}

let nextOverlayId = 1;
let nextDocBlockId = 1;

const toHexByte = (value: number): string =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');

const sampleBackgroundHex = (
  canvas: HTMLCanvasElement,
  item: Pick<ExtractedTextItem, 'origFx' | 'origFy' | 'origFw' | 'origFh'>,
): string => {
  const ctx = canvas.getContext('2d');
  if (!ctx || canvas.width === 0 || canvas.height === 0) return '#ffffff';

  const w = canvas.width;
  const h = canvas.height;
  const xLeft = Math.max(0, Math.min(w - 1, Math.floor(item.origFx * w) - 2));
  const xRight = Math.max(0, Math.min(w - 1, Math.ceil((item.origFx + item.origFw) * w) + 2));
  const yTop = Math.max(0, Math.min(h - 1, Math.floor(item.origFy * h) - 2));
  const yBottom = Math.max(0, Math.min(h - 1, Math.ceil((item.origFy + item.origFh) * h) + 2));

  const points: [number, number][] = [
    [xLeft, yTop],
    [xRight, yTop],
    [xLeft, yBottom],
    [xRight, yBottom],
  ];

  const samples = points.map(([px, py]) => {
    const data = ctx.getImageData(px, py, 1, 1).data;
    return [data[0] ?? 255, data[1] ?? 255, data[2] ?? 255] as const;
  });

  const reds = samples.map((sample) => sample[0]).sort((a, b) => a - b);
  const greens = samples.map((sample) => sample[1]).sort((a, b) => a - b);
  const blues = samples.map((sample) => sample[2]).sort((a, b) => a - b);
  const r = reds[1] ?? 255;
  const g = greens[1] ?? 255;
  const b = blues[1] ?? 255;

  if (r > 244 && g > 244 && b > 244) return '#ffffff';
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
};

export const readImageAsPng = async (
  file: File,
): Promise<{ png: Uint8Array; url: string; width: number; height: number }> => {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process image canvas.');

  ctx.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode PNG image.');

  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    url: URL.createObjectURL(blob),
    width: bitmap.width,
    height: bitmap.height,
  };
};

export const trimCanvasToPng = async (source: HTMLCanvasElement): Promise<SignatureResult | null> => {
  const ctx = source.getContext('2d');
  if (!ctx || source.width === 0 || source.height === 0) return null;

  const { width, height } = source;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const colIndices = Array.from({ length: width }, (_, index) => index);
  const reversedCols = [...colIndices].reverse();
  const rowIndices = Array.from({ length: height }, (_, index) => index);

  const bounds = rowIndices.reduce(
    (acc, y) => {
      const rowOffset = y * width * 4;
      const firstX = colIndices.find((x) => pixels[rowOffset + x * 4 + 3] > 8);
      if (firstX === undefined) return acc;

      const lastX = reversedCols.find((x) => pixels[rowOffset + x * 4 + 3] > 8) ?? firstX;
      return {
        minX: Math.min(acc.minX, firstX),
        maxX: Math.max(acc.maxX, lastX),
        minY: Math.min(acc.minY, y),
        maxY: Math.max(acc.maxY, y),
      };
    },
    { minX: width, maxX: -1, minY: height, maxY: -1 },
  );

  if (bounds.maxX < 0) return null;

  const pad = 6;
  const cropW = bounds.maxX - bounds.minX + 1 + pad * 2;
  const cropH = bounds.maxY - bounds.minY + 1 + pad * 2;
  const out = document.createElement('canvas');
  out.width = cropW;
  out.height = cropH;
  const outCtx = out.getContext('2d');
  if (!outCtx) return null;

  outCtx.drawImage(source, bounds.minX - pad, bounds.minY - pad, cropW, cropH, 0, 0, cropW, cropH);
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
  if (!blob) return null;

  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    url: URL.createObjectURL(blob),
    aspect: cropH / cropW,
  };
};

export const renderTypedSignature = async (
  name: string,
  inkHex: string,
): Promise<SignatureResult | null> => {
  const trimmed = name.trim();
  if (!trimmed) return null;

  await document.fonts.load('italic 200px "Instrument Serif"');
  const canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = inkHex;
  ctx.font = 'italic 200px "Instrument Serif", Georgia, serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(trimmed, 30, 180, 1340);
  return trimCanvasToPng(canvas);
};

export function useInPlaceEditorLogic(
  pdf: LoadedPdf,
  onDone: (detail: string) => void,
  onError: (message?: string) => void,
) {
  const boxRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textEditorRef = useRef<HTMLTextAreaElement>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const extractedPagesRef = useRef<Set<number>>(new Set());
  const libDocRef = useRef<Promise<PDFDocument> | undefined>(undefined);
  const viewportsRef = useRef<Map<number, PageViewport>>(new Map());

  const defaultPage = 1;
  const defaultPageW = 612;
  const defaultBoxW = 800;
  const defaultShowOutlines = true;

  const [page, setPage] = useState(defaultPage);
  const [pageUrl, setPageUrl] = useState<string>();
  const [pageW, setPageW] = useState(defaultPageW);
  const [boxW, setBoxW] = useState(defaultBoxW);
  const [extractedByPage, setExtractedByPage] = useState<Record<number, ExtractedTextItem[]>>({});
  const [originalMetaById, setOriginalMetaById] = useState<Record<string, OriginalItemMeta>>({});
  const [coverById, setCoverById] = useState<Record<string, string>>({});
  const [extracting, setExtracting] = useState(false);
  const [overlays, setOverlays] = useState<OverlayElement[]>([]);
  const [selection, setSelection] = useState<EditorSelection>();
  const [showOutlines, setShowOutlines] = useState(defaultShowOutlines);
  const [sigOpen, setSigOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const trackUrl = useCallback((url: string) => {
    objectUrlsRef.current.push(url);
    return url;
  }, []);

  /** What changed about an existing line, as a content-stream edit (null = untouched). */
  const toItemEdit = useCallback(
    (item: ExtractedTextItem): ItemEdit | null => {
      const orig = originalMetaById[item.id];
      const edit: ItemEdit = {};
      if (item.deleted) edit.text = '';
      else if (item.text !== item.originalText) edit.text = item.text;
      if (orig && Math.abs(item.fontSize - orig.fontSize) > 0.25) edit.size = item.fontSize;
      if (orig && item.bold && !orig.bold) edit.bold = true;
      if (orig && item.italic && !orig.italic) edit.italic = true;
      if (orig && item.color.toLowerCase() !== orig.color.toLowerCase()) edit.color = item.color;
      const vp = viewportsRef.current.get(item.page);
      if (vp && (Math.abs(item.fx - item.origFx) > 0.0015 || Math.abs(item.fy - item.origFy) > 0.0015)) {
        const [ax, ay] = vp.convertToPdfPoint(item.origFx * vp.width, item.origFy * vp.height);
        const [bx, by] = vp.convertToPdfPoint(item.fx * vp.width, item.fy * vp.height);
        edit.dx = bx - ax;
        edit.dy = by - ay;
      }
      return Object.keys(edit).length ? edit : null;
    },
    [originalMetaById],
  );

  const pageItems = useMemo(() => extractedByPage[page] ?? [], [extractedByPage, page]);
  const pageOverlays = useMemo(() => overlays.filter((overlay) => overlay.page === page), [overlays, page]);

  const textEdits = useMemo(
    () =>
      new Map(
        Object.values(extractedByPage)
          .flat()
          .flatMap((item) => {
            const edit = toItemEdit(item);
            return edit ? [[item.id, edit] as const] : [];
          }),
      ),
    [extractedByPage, toItemEdit],
  );

  const totalChanges = textEdits.size + overlays.length;
  const selectedExtracted = useMemo(
    () => (selection?.source === 'extracted' ? pageItems.find((item) => item.id === selection.id) : undefined),
    [selection, pageItems],
  );
  const selectedOverlay = useMemo(
    () => (selection?.source === 'overlay' ? overlays.find((overlay) => overlay.id === selection.id) : undefined),
    [selection, overlays],
  );

  // added text boxes use the built-in fonts; edits to existing text use the page's own fonts
  const unsupportedList = useMemo(
    () => Array.from(new Set(overlays.flatMap((overlay) => (overlay.kind === 'text' ? unsupportedChars(overlay.text ?? '') : [])))),
    [overlays],
  );

  const scalePxPerPt = boxW / Math.max(1, pageW);
  const isItemDirty = useCallback((item: ExtractedTextItem) => toItemEdit(item) !== null, [toItemEdit]);

  const updateExtractedItem = (id: string, patch: Partial<ExtractedTextItem>) => {
    setExtractedByPage((prev) => ({
      ...prev,
      [page]: (prev[page] ?? []).map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const resetExtractedItem = (item: ExtractedTextItem) => {
    const orig = originalMetaById[item.id];
    updateExtractedItem(item.id, {
      text: item.originalText,
      fx: item.origFx,
      fy: item.origFy,
      fw: item.origFw,
      fh: item.origFh,
      fontSize: orig?.fontSize ?? item.fontSize,
      bold: orig?.bold ?? item.bold,
      italic: orig?.italic ?? item.italic,
      fontFamily: orig?.fontFamily ?? item.fontFamily,
      color: orig?.color ?? item.color,
      deleted: false,
    });
  };

  const addOverlay = (kind: OverlayKind, extra: Partial<OverlayElement> = {}) => {
    const next: OverlayElement = {
      id: nextOverlayId++,
      page,
      kind,
      fx: 0.14,
      fy: 0.2,
      fw: kind === 'text' ? 0.36 : 0.28,
      fh: kind === 'text' ? 0.05 : 0.04,
      text: kind === 'text' ? 'New text' : undefined,
      size: 14,
      color: kind === 'mark' ? '#ffdc1a' : kind === 'white' ? '#ffffff' : '#15171c',
      fontFamily: 'sans-serif',
      ...extra,
    };
    setOverlays((prev) => [...prev, next]);
    setSelection({ source: 'overlay', id: next.id });
  };

  const updateOverlay = (id: number, patch: Partial<OverlayElement>) => {
    setOverlays((prev) => prev.map((overlay) => (overlay.id === id ? { ...overlay, ...patch } : overlay)));
  };

  const removeSelectedOverlay = () => {
    if (!selectedOverlay) return;
    setOverlays((prev) => prev.filter((overlay) => overlay.id !== selectedOverlay.id));
    setSelection(undefined);
  };

  const handleImageUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const encoded = await readImageAsPng(file);
      const containerHeight = boxRef.current?.clientHeight || boxW * 1.3;
      const ratio = boxW / containerHeight;
      const fw = 0.28;
      const fh = Math.min(0.6, Math.max(0.05, fw * (encoded.height / encoded.width) * ratio));
      addOverlay('image', { fw, fh, img: { url: trackUrl(encoded.url), png: encoded.png } });
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleInsertSignature = (sig: SignatureResult) => {
    const containerHeight = boxRef.current?.clientHeight || boxW * 1.3;
    const ratio = boxW / containerHeight;
    const fw = 0.26;
    const fh = Math.min(0.35, Math.max(0.04, fw * sig.aspect * ratio));
    const ownedUrl = trackUrl(URL.createObjectURL(new Blob([sig.png as BlobPart], { type: 'image/png' })));
    addOverlay('image', {
      fx: 0.56,
      fy: 0.74,
      fw,
      fh,
      img: { url: ownedUrl, png: sig.png },
      isSignature: true,
    });
    setSigOpen(false);
  };

  const handleSavePdf = async () => {
    setBusy(true);
    onError(undefined);
    try {
      const overlayInputs: InPlaceOverlay[] = overlays.map((overlay) => ({
        page: overlay.page,
        kind: overlay.kind === 'image' ? 'image' : overlay.kind === 'text' ? 'text' : 'rect',
        fx: overlay.fx,
        fy: overlay.fy,
        fw: overlay.fw,
        fh: overlay.fh,
        text: overlay.text,
        size: overlay.size,
        color:
          overlay.kind === 'white'
            ? [1, 1, 1]
            : hexToRgbTuple(overlay.color ?? (overlay.kind === 'mark' ? '#ffdc1a' : '#15171c')),
        opacity: overlay.kind === 'mark' ? 0.38 : 1,
        bold: overlay.bold,
        italic: overlay.italic,
        fontFamily: overlay.fontFamily,
        png: overlay.img?.png,
      }));

      const { bytes: out, outcomes } = await applyInPlaceEdits(pdf.bytes, pdf.doc, textEdits, overlayInputs);
      const blocked = outcomes.filter((o) => o.result === 'unavailable');
      if (blocked.length) {
        const chars = [...new Set(blocked.flatMap((o) => o.missing))].join(' ');
        throw new Error(`This PDF's own font has no glyph for ${chars}, so ${blocked.length} edited line(s) can't be written in that font yet.`);
      }
      const outName = `${baseName(pdf.file.name)}-edited.pdf`;
      download(out, outName);
      onDone(`${totalChanges} change${totalChanges === 1 ? '' : 's'} applied · ${formatBytes(out.length)} · ${outName}`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handlePreviousPage = () => {
    setPage((prev) => Math.max(1, prev - 1));
    setSelection(undefined);
  };

  const handleNextPage = () => {
    setPage((prev) => Math.min(pdf.count, prev + 1));
    setSelection(undefined);
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.target === event.currentTarget || target.dataset.bgCanvas === '1') {
      setSelection(undefined);
    }
  };

  const handleOverlayTextChange = (nextText: string) => {
    if (!selectedOverlay) return;
    const linesCount = Math.max(1, nextText.split('\n').length);
    const containerH = boxRef.current?.clientHeight || 1;
    const minHeight = (linesCount * (selectedOverlay.size ?? 14) * 1.25 + 8) * scalePxPerPt / containerH;
    updateOverlay(selectedOverlay.id, {
      text: nextText,
      fh: Math.max(selectedOverlay.fh, minHeight),
    });
  };

  useEffect(() => {
    extractedPagesRef.current.clear();
    viewportsRef.current.clear();
    libDocRef.current = undefined;
    setPage(1);
    setExtractedByPage({});
    setOriginalMetaById({});
    setCoverById({});
    setOverlays([]);
    setSelection(undefined);
  }, [pdf]);

  useEffect(() => {
    let alive = true;
    setExtracting(true);

    void (async () => {
      try {
        const pdfPage = await pdf.doc.getPage(page);
        const vp = pdfPage.getViewport({ scale: 1 });
        if (alive) setPageW(vp.width);

        const canvas = await renderPage(pdf.doc, page, { width: 900 });
        if (!alive) return;
        setPageUrl(canvas.toDataURL('image/jpeg', 0.9));

        if (!extractedPagesRef.current.has(page)) {
          libDocRef.current ??= load(pdf.bytes);
          const analysis = analyzePageText(await libDocRef.current, page - 1);
          viewportsRef.current.set(page, vp);
          const items = analysis.items.filter((it) => it.editable).map((it) => runToExtracted(it, vp));
          if (!alive) return;

          extractedPagesRef.current.add(page);
          const metaEntries = items.map(
            (item) =>
              [
                item.id,
                {
                  fontSize: item.fontSize,
                  bold: item.bold,
                  italic: item.italic,
                  fontFamily: item.fontFamily,
                  color: item.color,
                },
              ] as const,
          );
          const coverEntries = items.map((item) => [item.id, sampleBackgroundHex(canvas, item)] as const);

          setOriginalMetaById((prev) => ({ ...prev, ...Object.fromEntries(metaEntries) }));
          setCoverById((prev) => ({ ...prev, ...Object.fromEntries(coverEntries) }));
          setExtractedByPage((prev) => ({ ...prev, [page]: items }));
        }
      } catch (err) {
        if (alive) onError((err as Error).message);
      } finally {
        if (alive) setExtracting(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [pdf, page, onError]);

  useEffect(() => {
    if (!boxRef.current) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setBoxW(entry.contentRect.width);
    });
    ro.observe(boxRef.current);
    return () => ro.disconnect();
  }, [pageUrl]);

  useEffect(() => {
    if (selection?.source === 'extracted') {
      textEditorRef.current?.focus();
    }
  }, [selection]);

  useEffect(
    () => () => {
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  const noTextOnPage = !extracting && Boolean(extractedByPage[page]) && pageItems.length === 0;

  return {
    boxRef,
    fileInputRef,
    textEditorRef,
    page,
    pageUrl,
    pageItems,
    pageOverlays,
    selection,
    setSelection,
    showOutlines,
    setShowOutlines,
    sigOpen,
    setSigOpen,
    busy,
    totalChanges,
    selectedExtracted,
    selectedOverlay,
    coverById,
    setCoverById,
    unsupportedList,
    scalePxPerPt,
    noTextOnPage,
    isItemDirty,
    updateExtractedItem,
    resetExtractedItem,
    addOverlay,
    updateOverlay,
    removeSelectedOverlay,
    handleOverlayTextChange,
    handleImageUpload,
    handleInsertSignature,
    handleSavePdf,
    handlePreviousPage,
    handleNextPage,
    handleCanvasPointerDown,
  };
}

export function useDocumentEditorLogic(
  pdf: LoadedPdf,
  onDone: (detail: string) => void,
  onError: (message?: string) => void,
) {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<string[]>([]);

  const defaultKeepBreaks = true;
  const defaultLoading = true;

  const [pages, setPages] = useState<DocPage[]>([]);
  const [loading, setLoading] = useState(defaultLoading);
  const [keepPageBreaks, setKeepPageBreaks] = useState(defaultKeepBreaks);
  const [targetPageForAdd, setTargetPageForAdd] = useState(1);
  const [sigOpen, setSigOpen] = useState(false);
  const [busyMode, setBusyMode] = useState<'pdf' | 'docx' | null>(null);

  const unsupportedList = useMemo(() => {
    const allText = pages.flatMap((page) =>
      page.blocks.map((block) => (block.kind === 'image' ? block.caption ?? '' : block.text)),
    );
    return Array.from(new Set(unsupportedChars(allText.join('\n').replace(/[\n\r\t]/g, ''))));
  }, [pages]);

  const totalBlocks = useMemo(() => pages.reduce((sum, docPage) => sum + docPage.blocks.length, 0), [pages]);

  const updateBlock = (pageNumber: number, blockId: string, updater: (block: DocBlock) => DocBlock) => {
    setPages((prev) =>
      prev.map((docPage) =>
        docPage.pageNumber === pageNumber
          ? { ...docPage, blocks: docPage.blocks.map((block) => (block.id === blockId ? updater(block) : block)) }
          : docPage,
      ),
    );
  };

  const removeBlock = (pageNumber: number, blockId: string) => {
    setPages((prev) =>
      prev.map((docPage) =>
        docPage.pageNumber === pageNumber
          ? { ...docPage, blocks: docPage.blocks.filter((block) => block.id !== blockId) }
          : docPage,
      ),
    );
  };

  const moveBlock = (pageNumber: number, index: number, direction: -1 | 1) => {
    setPages((prev) =>
      prev.map((docPage) => {
        if (docPage.pageNumber !== pageNumber) return docPage;
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= docPage.blocks.length) return docPage;

        const nextBlocks = [...docPage.blocks];
        const [moved] = nextBlocks.splice(index, 1);
        if (!moved) return docPage;
        nextBlocks.splice(targetIndex, 0, moved);
        return { ...docPage, blocks: nextBlocks };
      }),
    );
  };

  const appendBlock = (pageNumber: number, block: DocBlock) => {
    setPages((prev) => {
      if (!prev.length) return [{ pageNumber: 1, blocks: [block] }];
      return prev.map((docPage) =>
        docPage.pageNumber === pageNumber ? { ...docPage, blocks: [...docPage.blocks, block] } : docPage,
      );
    });
  };

  const addTextBlock = (kind: 'heading' | 'paragraph' | 'list', pageNumber = targetPageForAdd) => {
    const block: DocBlock = {
      id: `doc-b-${nextDocBlockId++}`,
      kind,
      level: kind === 'heading' ? 2 : 3,
      text: kind === 'heading' ? 'New Section Heading' : kind === 'list' ? '• List item' : 'Write paragraph text here...',
      bold: kind === 'heading',
      italic: false,
      fontSize: kind === 'heading' ? 16 : 11,
    };
    appendBlock(pageNumber, block);
  };

  const handleImageFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const encoded = await readImageAsPng(file);
      objectUrlsRef.current.push(encoded.url);
      appendBlock(targetPageForAdd, {
        id: `doc-img-${nextDocBlockId++}`,
        kind: 'image',
        png: encoded.png,
        url: encoded.url,
        width: encoded.width,
        height: encoded.height,
        caption: '',
      });
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleInsertSignature = (sig: SignatureResult) => {
    const width = 220;
    const height = Math.max(36, Math.round(width * sig.aspect));
    const ownedUrl = URL.createObjectURL(new Blob([sig.png as BlobPart], { type: 'image/png' }));
    objectUrlsRef.current.push(ownedUrl);
    appendBlock(targetPageForAdd, {
      id: `doc-sig-${nextDocBlockId++}`,
      kind: 'image',
      png: sig.png,
      url: ownedUrl,
      width,
      height,
      caption: 'Signature',
    });
    setSigOpen(false);
  };

  const handleExportPdf = async () => {
    setBusyMode('pdf');
    onError(undefined);
    try {
      const bytes = await buildPdfFromDocument(pages, {
        title: baseName(pdf.file.name),
        keepPageBreaks,
      });
      const outName = `${baseName(pdf.file.name)}-typeset.pdf`;
      download(bytes, outName);
      onDone(`Typeset PDF exported · ${formatBytes(bytes.length)} · ${outName}`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusyMode(null);
    }
  };

  const handleExportDocx = async () => {
    setBusyMode('docx');
    onError(undefined);
    try {
      const bytes = await buildDocxFromDocument(pages, {
        title: baseName(pdf.file.name),
        keepPageBreaks,
      });
      const outName = `${baseName(pdf.file.name)}-editable.docx`;
      download(bytes, outName, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      onDone(`Editable Word document exported · ${formatBytes(bytes.length)} · ${outName}`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusyMode(null);
    }
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void (async () => {
      try {
        const extracted = await extractDocumentPages(pdf.doc);
        if (!alive) return;
        extracted.forEach((docPage) => {
          docPage.blocks.forEach((block) => {
            if (block.kind === 'image' && block.url) objectUrlsRef.current.push(block.url);
          });
        });
        setPages(extracted);
        setTargetPageForAdd(extracted[0]?.pageNumber ?? 1);
      } catch (err) {
        if (alive) onError((err as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [pdf, onError]);

  useEffect(
    () => () => {
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  return {
    imageInputRef,
    pages,
    loading,
    keepPageBreaks,
    setKeepPageBreaks,
    setTargetPageForAdd,
    sigOpen,
    setSigOpen,
    busyMode,
    unsupportedList,
    totalBlocks,
    updateBlock,
    removeBlock,
    moveBlock,
    addTextBlock,
    handleImageFile,
    handleInsertSignature,
    handleExportPdf,
    handleExportDocx,
  };
}
