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
      const [x0, y0, x1, y1] = Array.from(args[2] as ArrayLike<number>);
      const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => vp.convertToViewportPoint(ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]));
      const left = Math.max(0, Math.min(...pts.map((p) => p[0])) / vp.width), right = Math.min(1, Math.max(...pts.map((p) => p[0])) / vp.width);
      const top = Math.max(0, Math.min(...pts.map((p) => p[1])) / vp.height), bottom = Math.min(1, Math.max(...pts.map((p) => p[1])) / vp.height);
      const rect = { x: left, y: top, w: right - left, h: bottom - top };
      if (!(rect.w > 0.94 && rect.h > 0.94) && !(rect.w < 0.008 || rect.h < 0.005)) out.push({ rect, kind: lum < 0.22 ? 'dark' : 'light' });
    }
  });
  return out;
}
