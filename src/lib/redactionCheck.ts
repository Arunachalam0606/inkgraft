import type { FRect } from './raster';

type Matrix6 = [number, number, number, number, number, number];
export interface FilledBox { rect: FRect; kind: 'dark' | 'light' }
/** The part of a pdf.js viewport we need. */
interface Viewport { width: number; height: number; convertToViewportPoint(x: number, y: number): number[] }
/** pdf.js operator list and the OPS table (passed in so this runs under the browser build and the node legacy build alike). */
export interface OpList { fnArray: number[]; argsArray: unknown[] }

const mul = (a: Matrix6, b: Matrix6): Matrix6 => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

function lumOf(args: unknown): number | null {
  if (!Array.isArray(args)) return null;
  if (args.length === 1 && typeof args[0] === 'string' && args[0].startsWith('#') && args[0].length >= 7) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt((args[0] as string).slice(i, i + 2), 16) / 255);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }
  if (args.length === 3 && args.every((v) => typeof v === 'number')) {
    const s = (args as number[]).some((v) => v > 1) ? 255 : 1;
    return (0.299 * args[0] + 0.587 * args[1] + 0.114 * args[2]) / s;
  }
  return null;
}

/**
 * Bounding box of each subpath in pdf.js path data (DrawOPS: 0 moveTo x y, 1 lineTo x y, 2 curveTo 6 numbers,
 * 3 quadraticCurveTo 4 numbers, 4 closePath). A new moveTo starts a subpath, so one fill holding several
 * rectangles gives several boxes. If the data is missing or malformed, falls back to the union minMax.
 */
function subpathBoxes(data: unknown, minMax: ArrayLike<number>): number[][] {
  const d = Array.isArray(data) ? data[0] : null;
  const fallback = [Array.from(minMax)];
  if (!d || typeof d.length !== 'number') return fallback;
  const arity: Record<number, number> = { 0: 2, 1: 2, 2: 6, 3: 4, 4: 0 };
  const boxes: number[][] = [];
  let cur: number[] | null = null;
  for (let i = 0; i < d.length;) {
    const op = d[i++], n = arity[op];
    if (n === undefined || i + n > d.length) return fallback;
    if (op === 0 && cur) { boxes.push(cur); cur = null; }
    for (let j = 0; j < n; j += 2) {
      const x = d[i + j], y = d[i + j + 1];
      cur = cur ? [Math.min(cur[0], x), Math.min(cur[1], y), Math.max(cur[2], x), Math.max(cur[3], y)] : [x, y, x, y];
    }
    i += n;
  }
  if (cur) boxes.push(cur);
  return boxes.length ? boxes : fallback;
}

/**
 * Every opaque filled area on a page, as fractions of the page. pdf.js 6 emits each path as
 * constructPath [paintOp, [pathData], minMax], so a fill is one op carrying its own bbox.
 * shortcut: fill opacity, patterns and z-order against the text are ignored; a light panel drawn
 * behind text is reported too. Upgrade if that gets noisy.
 */
export function findFilledBoxes(opList: OpList, OPS: Record<string, number>, vp: Viewport): FilledBox[] {
  const fills = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const stack: { ctm: Matrix6; lum: number }[] = [];
  let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
  let lum = 0; // PDF default fill is black
  const out: FilledBox[] = [];

  opList.fnArray.forEach((fn, i) => {
    const args = opList.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push({ ctm, lum });
    else if (fn === OPS.restore) { const p = stack.pop(); if (p) ({ ctm, lum } = p); }
    else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) ctm = mul(ctm, args.slice(0, 6) as Matrix6);
    else if (fn === OPS.setFillGray && typeof args?.[0] === 'number') lum = args[0];
    else if (fn === OPS.setFillRGBColor) lum = lumOf(args) ?? lum;
    else if (fn === OPS.setFillCMYKColor && Array.isArray(args) && args.length >= 4) {
      const [c, m, y, k] = args as number[];
      lum = 0.299 * (1 - c) * (1 - k) + 0.587 * (1 - m) * (1 - k) + 0.114 * (1 - y) * (1 - k);
    } else if (fn === OPS.constructPath && Array.isArray(args) && fills.has(args[0] as number) && args[2]) {
      for (const [x0, y0, x1, y1] of subpathBoxes(args[1], args[2] as ArrayLike<number>)) {
        const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => vp.convertToViewportPoint(ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]));
        const left = Math.max(0, Math.min(...pts.map((p) => p[0])) / vp.width), right = Math.min(1, Math.max(...pts.map((p) => p[0])) / vp.width);
        const top = Math.max(0, Math.min(...pts.map((p) => p[1])) / vp.height), bottom = Math.min(1, Math.max(...pts.map((p) => p[1])) / vp.height);
        const rect = { x: left, y: top, w: right - left, h: bottom - top };
        if (!(rect.w > 0.94 && rect.h > 0.94) && !(rect.w < 0.008 || rect.h < 0.005)) out.push({ rect, kind: lum < 0.22 ? 'dark' : 'light' });
      }
    }
  });
  return out;
}

/**
 * Share of the page (0-1) painted by images, summed over placements (overlaps count twice, then capped at 1).
 * A scanned body under a typed header shows up here even though the page has some real text.
 * Form XObjects (pdf.js flattens them between paintFormXObjectBegin/End) apply their matrix, and repeated or
 * grouped image paints count once per placement.
 * shortcut: form bbox clipping is ignored, so an image clipped small by its form is over-counted; upgrade if noisy.
 */
export function imageCoverage(opList: OpList, OPS: Record<string, number>, vp: { width: number; height: number }): number {
  const single = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].filter((o) => o !== undefined));
  const stack: Matrix6[] = [];
  let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
  let area = 0;
  const det = (m: Matrix6) => Math.abs(m[0] * m[3] - m[1] * m[2]);
  opList.fnArray.forEach((fn, i) => {
    const args = opList.argsArray[i] as unknown[];
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (fn === OPS.paintFormXObjectBegin && Array.isArray(args) && ((args[0] as ArrayLike<number> | undefined)?.length ?? 0) >= 6) ctm = mul(ctm, Array.from(args[0] as ArrayLike<number>).slice(0, 6) as Matrix6); // pdf.js hands the matrix over as a typed array
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) ctm = mul(ctm, args.slice(0, 6) as Matrix6);
    else if (single.has(fn)) area += det(ctm);
    else if (fn === OPS.paintImageXObjectRepeat && Array.isArray(args)) {
      const [, sx, sy, pos] = args as [unknown, number, number, ArrayLike<number>];
      area += det(ctm) * Math.abs(sx * sy) * Math.floor((pos?.length ?? 0) / 2);
    } else if ((fn === OPS.paintImageMaskXObjectGroup || fn === OPS.paintInlineImageXObjectGroup) && Array.isArray(args)) {
      // mask group: args[0] is the image list; inline group: args[1] is the placement map
      const list = (fn === OPS.paintImageMaskXObjectGroup ? args[0] : args[1]) as { transform?: number[] }[] | undefined;
      for (const g of Array.isArray(list) ? list : []) if (g.transform?.length === 6) area += det(mul(ctm, g.transform as Matrix6));
    }
  });
  return Math.min(1, area / (vp.width * vp.height));
}

/**
 * The page rectangle (fractions, top-left origin) of the one image that covers at least half of the page, or
 * undefined. A scan placed on a page of its own colour is cropped to this before cleaning, so the backdrop never
 * counts as paper. shortcut: only single image paints (the usual scan); form clipping is ignored.
 */
export function placedScan(opList: OpList, OPS: Record<string, number>, vp: Viewport): FRect | undefined {
  const single = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject].filter((o) => o !== undefined));
  const stack: Matrix6[] = [];
  let ctm: Matrix6 = [1, 0, 0, 1, 0, 0], best: FRect | undefined;
  opList.fnArray.forEach((fn, i) => {
    const args = opList.argsArray[i] as unknown[];
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (fn === OPS.paintFormXObjectBegin && Array.isArray(args) && ((args[0] as ArrayLike<number> | undefined)?.length ?? 0) >= 6) ctm = mul(ctm, Array.from(args[0] as ArrayLike<number>).slice(0, 6) as Matrix6);
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) ctm = mul(ctm, args.slice(0, 6) as Matrix6);
    else if (single.has(fn)) {
      const p = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => vp.convertToViewportPoint(ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]));
      const x0 = Math.max(0, Math.min(...p.map((q) => q[0]))) / vp.width, x1 = Math.min(1, Math.max(...p.map((q) => q[0])) / vp.width);
      const y0 = Math.max(0, Math.min(...p.map((q) => q[1]))) / vp.height, y1 = Math.min(1, Math.max(...p.map((q) => q[1])) / vp.height);
      const r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      if (r.w * r.h >= 0.5 && r.w * r.h > (best ? best.w * best.h : 0)) best = r;
    }
  });
  return best && best.w * best.h <= 0.97 ? best : undefined;
}
