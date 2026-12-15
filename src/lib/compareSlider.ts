export type Orientation = 'horizontal' | 'vertical';

export const clampPct = (n: number) => Math.min(100, Math.max(0, n));

/** Divider position (0-100) for a pointer at (x, y) inside a box. A zero-sized box keeps the middle. */
export function pointerPct(o: Orientation, x: number, y: number, box: { left: number; top: number; width: number; height: number }) {
  const size = o === 'horizontal' ? box.width : box.height;
  if (size <= 0) return 50;
  return clampPct(((o === 'horizontal' ? x - box.left : y - box.top) / size) * 100);
}

/** Next position for a key press, or undefined when the key does nothing. Arrows move along the divider's axis only. */
export function keyPct(o: Orientation, key: string, pct: number, shift = false) {
  const step = shift ? 10 : 2;
  const back = o === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
  const fwd = o === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
  if (key === back) return clampPct(pct - step);
  if (key === fwd) return clampPct(pct + step);
  if (key === 'Home') return 0;
  if (key === 'End') return 100;
  if (key === 'PageUp') return clampPct(pct - 10);
  if (key === 'PageDown') return clampPct(pct + 10);
  return undefined;
}

/** CSS clip-path that shows the part of the "after" image beyond the divider. */
export const afterClip = (o: Orientation, pct: number) => (o === 'horizontal' ? `inset(0 0 0 ${pct}%)` : `inset(${pct}% 0 0 0)`);
