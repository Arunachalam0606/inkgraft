// Pure geometry for the move / resize / rotate box. Screen space: y points down, angles are degrees clockwise,
// and a box is its centre, its unrotated size and its rotation about that centre.
export interface Box { cx: number; cy: number; w: number; h: number; rot: number }
export interface Size { w: number; h: number }
export interface Point { x: number; y: number }
export type Handle = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

export function rotate(x: number, y: number, deg: number): Point {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** -1, 0 or 1 on each axis: which side of the box the handle sits on. */
export const handleSigns = (h: Handle) => ({
  sx: h.includes('e') ? 1 : h.includes('w') ? -1 : 0,
  sy: h.includes('s') ? 1 : h.includes('n') ? -1 : 0,
});

/** Where a handle is in the container, after rotation. */
export function handlePoint(b: Box, h: Handle): Point {
  const { sx, sy } = handleSigns(h);
  const p = rotate((sx * b.w) / 2, (sy * b.h) / 2, b.rot);
  return { x: b.cx + p.x, y: b.cy + p.y };
}

/**
 * Drag `handle` by (dx, dy). The opposite corner (or side midpoint) stays where it is, rotated or not.
 * `lock` keeps the aspect ratio the box has now; `min` is the smallest side allowed.
 */
export function resizeBox(b: Box, handle: Handle, dx: number, dy: number, { lock = false, min = 1 } = {}): Box {
  const { sx, sy } = handleSigns(handle);
  const d = rotate(dx, dy, -b.rot);
  let w = b.w + sx * d.x, h = b.h + sy * d.y;
  if (lock) {
    // corners follow the pointer's projection onto the diagonal, sides their own axis
    const k = sx && sy ? (w * b.w + h * b.h) / (b.w ** 2 + b.h ** 2) : sx ? w / b.w : h / b.h;
    const s = Math.max(k, min / Math.min(b.w, b.h));
    w = b.w * s;
    h = b.h * s;
  } else {
    w = sx ? Math.max(min, w) : b.w;
    h = sy ? Math.max(min, h) : b.h;
  }
  const anchor = handlePoint(b, ((sy > 0 ? 'n' : sy < 0 ? 's' : '') + (sx > 0 ? 'w' : sx < 0 ? 'e' : '')) as Handle);
  const c = rotate((sx * w) / 2, (sy * h) / 2, b.rot);
  return { cx: anchor.x + c.x, cy: anchor.y + c.y, w, h, rot: b.rot };
}

/** Wrap to (-180, 180]. */
export const normalizeAngle = (deg: number) => {
  const a = ((deg % 360) + 360) % 360;
  return a > 180 ? a - 360 : a;
};

/** The box turns with the pointer around its centre; `snap` rounds the result to 15 degree steps. */
export function rotateTo(b: Box, from: Point, to: Point, snap = false): number {
  const at = (p: Point) => (Math.atan2(p.y - b.cy, p.x - b.cx) * 180) / Math.PI;
  const a = b.rot + at(to) - at(from);
  return normalizeAngle(snap ? Math.round(a / 15) * 15 : a);
}

/** Keep an upright box inside the container; a rotated one only has to keep its centre inside. */
export function clampMove(b: Box, stage: Size): Box {
  const mx = b.rot ? 0 : b.w / 2, my = b.rot ? 0 : b.h / 2;
  const clamp = (v: number, m: number, size: number) => Math.min(Math.max(m, size - m), Math.max(m, v));
  return { ...b, cx: clamp(b.cx, mx, stage.w), cy: clamp(b.cy, my, stage.h) };
}

/** A box as fractions of its container: the unrotated top-left and size. */
export const toFractions = (b: Box, stage: Size) => ({
  fx: (b.cx - b.w / 2) / stage.w, fy: (b.cy - b.h / 2) / stage.h, fw: b.w / stage.w, fh: b.h / stage.h,
});

/**
 * The same box for pdf-lib, which draws from a bottom-left origin and turns counter-clockwise about it.
 * `vp` is a scale-1 pdf.js viewport and the box is in its coordinates, so page rotation and CropBox are honoured.
 */
export function pdfPlacement(vp: { rotation: number; convertToPdfPoint(x: number, y: number): number[] }, b: Box) {
  const o = handlePoint(b, 'sw');
  const [x, y] = vp.convertToPdfPoint(o.x, o.y);
  // PDF units per viewport pixel: not 1 on pages that set /UserUnit
  const [x0, y0] = vp.convertToPdfPoint(0, 0), [x1, y1] = vp.convertToPdfPoint(1, 0);
  const k = Math.hypot(x1 - x0, y1 - y0);
  return { x, y, w: b.w * k, h: b.h * k, rot: normalizeAngle(vp.rotation - b.rot) };
}
