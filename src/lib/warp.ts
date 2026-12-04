// Perspective correction: a homography from 4 point pairs, solved by Gaussian elimination. Pure; tests/warp.test.ts.
export type Pt = [number, number];

/** 3x3 matrix (row-major, h33 = 1) mapping each `from[i]` to `to[i]`. */
export function homography(from: Pt[], to: Pt[]): number[] {
  const A: number[][] = [], b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // Gaussian elimination with partial pivoting on the 8x8 system
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) throw new Error('Corners are degenerate (three in a line?)');
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return [...b.map((v, i) => v / A[i][i]), 1];
}

export const apply = (h: number[], x: number, y: number): Pt => {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
};

/** Warp the quad `corners` (TL, TR, BR, BL in source pixels) of `src` into a W x H RGBA buffer (bilinear). */
export function warp(src: { data: Uint8ClampedArray; width: number; height: number }, corners: Pt[], W: number, H: number) {
  const h = homography([[0, 0], [W, 0], [W, H], [0, H]], corners);
  const out: Uint8ClampedArray<ArrayBuffer> = new Uint8ClampedArray(W * H * 4), { data, width, height } = src;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [sx, sy] = apply(h, x + 0.5, y + 0.5);
    const x0 = Math.min(width - 2, Math.max(0, Math.floor(sx - 0.5))), y0 = Math.min(height - 2, Math.max(0, Math.floor(sy - 0.5)));
    const fx = Math.min(1, Math.max(0, sx - 0.5 - x0)), fy = Math.min(1, Math.max(0, sy - 0.5 - y0));
    const o = (y * W + x) * 4;
    for (let c = 0; c < 4; c++) {
      const i = (y0 * width + x0) * 4 + c;
      const top = data[i] * (1 - fx) + data[i + 4] * fx, bot = data[i + width * 4] * (1 - fx) + data[i + width * 4 + 4] * fx;
      out[o + c] = top * (1 - fy) + bot * fy;
    }
  }
  return out;
}
