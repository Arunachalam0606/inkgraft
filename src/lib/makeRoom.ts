// "Make room" for an added image: which text runs move down, and how far. Pure; viewport points, y down.
export interface Rect { x0: number; y0: number; x1: number; y1: number }
export interface RoomRun { id: string; box: Rect }
export interface RoomPlan {
  shifts: Map<string, number>;
  offPage: string[];
  /** per image, in input order: lines it pushed and by how much */
  images: { lines: number; pt: number }[];
  /** lines that would leave the page (0 unless refused) */
  offLines: number;
}

const overlapX = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1;
const lineCount = (rs: Rect[]) => rs.map((r) => r.y1).sort((a, b) => a - b).filter((y, i, all) => !i || y - all[i - 1] > 2).length;

/** Another piece of the same line: producers often split a line into several runs a word space apart. */
const sameLine = (a: Rect, b: Rect) => {
  const h = Math.min(a.y1 - a.y0, b.y1 - b.y0);
  return Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > h / 2 && Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) < h * 0.6;
};

/** Push text runs in each image's column below it. Images are handled top-down and shifts add up. */
export function planRoom(runs: RoomRun[], images: Rect[], pageH: number, gap = 6): RoomPlan {
  const shifts = new Map<string, number>();
  const per = images.map(() => ({ lines: 0, pt: 0 }));
  const boxes = runs.map((r) => ({ id: r.id, ...r.box }));
  for (const i of images.map((_, n) => n).sort((a, b) => images[a].y0 - images[b].y0)) {
    const img = images[i];
    const moved = new Set(boxes.filter((r) => overlapX(r, img) && r.y1 > img.y0));
    if (!moved.size) continue;
    const pt = img.y1 + gap - Math.min(...[...moved].map((r) => r.y0));
    if (pt <= 0) continue;
    // also take what a moved line would land on (short lines beside the image's x-range) and the rest of its line
    for (const s of moved) {
      for (const r of boxes) {
        if (sameLine(s, r) || (overlapX(s, r) && r.y0 > s.y0 && r.y0 < s.y1 + pt)) moved.add(r);
      }
    }
    per[i] = { lines: lineCount([...moved]), pt };
    for (const r of moved) {
      r.y0 += pt;
      r.y1 += pt;
      shifts.set(r.id, (shifts.get(r.id) ?? 0) + pt);
    }
  }
  const off = boxes.filter((r) => shifts.has(r.id) && r.y1 > pageH);
  // no flowing onto the next page: too little space refuses the whole page
  if (off.length) return { shifts: new Map(), offPage: off.map((r) => r.id), images: per, offLines: lineCount(off) };
  return { shifts, offPage: [], images: per, offLines: 0 };
}

/** Render pixels in `region` (minus `holes`) that differ from `bg`: lines, borders, pictures, non-editable text. */
export function strayInk(rgba: Uint8ClampedArray, w: number, pxPerPt: number, region: Rect, holes: Rect[], bg: [number, number, number]): number {
  const h = rgba.length / 4 / w;
  const px = (r: Rect) => ({
    x0: Math.max(0, Math.floor(r.x0 * pxPerPt)), y0: Math.max(0, Math.floor(r.y0 * pxPerPt)),
    x1: Math.min(w, Math.ceil(r.x1 * pxPerPt)), y1: Math.min(h, Math.ceil(r.y1 * pxPerPt)),
  });
  const a = px(region);
  const skip = holes.map(px).filter((r) => overlapX(r, a) && r.y0 < a.y1 && a.y0 < r.y1);
  let count = 0;
  for (let y = a.y0; y < a.y1; y++) {
    const row = skip.filter((r) => y >= r.y0 && y < r.y1);
    for (let x = a.x0; x < a.x1; x++) {
      if (row.some((r) => x >= r.x0 && x < r.x1)) continue;
      const i = (y * w + x) * 4;
      if (Math.max(Math.abs(rgba[i] - bg[0]), Math.abs(rgba[i + 1] - bg[1]), Math.abs(rgba[i + 2] - bg[2])) > 48) count++;
    }
  }
  return count;
}
