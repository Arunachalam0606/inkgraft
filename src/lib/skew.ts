/**
 * Tilt of the text lines in degrees (positive: the lines run downhill to the right), from an ink mask (1 = ink).
 * Projection profile: at the right angle the ink piles into sharp rows, so the sum of squared row counts peaks.
 * Searches +-5 degrees in 0.1 steps on a mask shrunk to about 1000 px; returns 0 when no angle beats level by 5%.
 * shortcut: assumes mostly horizontal text lines; a page of drawings or columns of vertical text may mislead it.
 */
export function estimateSkew(ink: ArrayLike<number>, w: number, h: number): number {
  const f = Math.max(1, Math.ceil(Math.max(w, h) / 1000)), pts: number[] = [];
  const cells = new Set<number>(), cw = Math.ceil(w / f);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink[y * w + x]) cells.add(Math.floor(y / f) * cw + Math.floor(x / f));
  for (const c of cells) pts.push(c % cw, Math.floor(c / cw));
  const rows = Math.ceil(h / f), score = (deg: number) => {
    const s = Math.sin((deg * Math.PI) / 180), c = Math.cos((deg * Math.PI) / 180), off = Math.ceil(Math.ceil(w / f) * Math.abs(s)) + 1;
    const hist = new Float64Array(rows + 2 * off + 2);
    for (let i = 0; i < pts.length; i += 2) hist[Math.round(pts[i + 1] * c - pts[i] * s) + off]++;
    return hist.reduce((a, v) => a + v * v, 0);
  };
  let best = 0, top = score(0);
  const level = top;
  for (let k = -50; k <= 50; k++) { const v = score(k / 10); if (v > top) { top = v; best = k / 10; } }
  return top > level * 1.05 ? best : 0;
}
