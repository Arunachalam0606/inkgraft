// Layout of a scanned page from OCR lines (working-image pixels): one baseline per line, segments, tab stops,
// blocks, alignment and size classes. Pure; the page is typeset from this so rows and columns line up.
import { ROW_TO_SIZE, type Box, type OcrLinePx } from './rebuild.ts';

export interface Segment { x0: number; x1: number; text: string; first: number; last: number; wall?: boolean } // word indices; x0 is snapped to a tab stop; wall: a rule or box side runs just left of it
export interface LayoutLine {
  src: number; x0: number; x1: number; baseline: number; size: number; cls: number; bold: boolean;
  heading: boolean; marker: boolean; justified: boolean; segments: Segment[];
}
export type Align = 'left' | 'justified' | 'center' | 'right';
export interface Block {
  lines: number[]; align: Align; left: number; right: number;
  indent: number; // first line starts this far right of the others (px), 0 when it does not
  hanging: number; // continuation lines start this far right of the list marker (px), 0 when not a list
  pitch: number; // regular distance between baselines
}
export interface ScanLayout { lines: LayoutLine[]; tabs: number[]; blocks: Block[]; sizes: number[] }
export interface LayoutOptions { pageW: number; para?: number[] } // para: optional paragraph id per input line

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const MARKER = /^(\d+\.|[a-z]\.|•)$|^•/;

/** Group sorted values into runs that stay within `tol` of the run's first value; return each run. */
function cluster(values: number[], tol: (first: number) => number) {
  const runs: number[][] = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    const run = runs[runs.length - 1];
    if (run && v - run[0] <= tol(run[0])) run.push(v); else runs.push([v]);
  }
  return runs;
}

export function layoutPage(input: OcrLinePx[], { pageW, para }: LayoutOptions): ScanLayout {
  const rows = input.map((l, src) => ({ l, src, words: l.words.filter((o) => o.text.trim()) })).filter((r) => r.words.length)
    .map(({ l, src, words }) => ({
      src, words,
      x0: Math.min(...words.map((o) => o.box.x)), x1: Math.max(...words.map((o) => o.box.x + o.box.w)),
      baseline: median(words.map((o) => o.box.y + o.box.h)), // tilted or ragged word boxes still get one baseline
      size: l.rowHeight, bold: words.every((o) => o.bold),
    })).sort((a, b) => a.baseline - b.baseline);

  // size classes: a size joins the class its running median is within 22% of
  const classes = cluster(rows.map((r) => r.size), (first) => 0.22 * first);
  const sizes = classes.map(median);
  const clsOf = (s: number) => sizes.reduce((best, c, i) => (Math.abs(c - s) < Math.abs(sizes[best] - s) ? i : best), 0);
  const count = sizes.map(() => 0);
  for (const r of rows) count[clsOf(r.size)]++;
  const body = count.indexOf(Math.max(...count));
  const mostlyBold = rows.filter((r) => r.bold).length > rows.length / 2;

  const lines: LayoutLine[] = rows.map((r) => {
    const cls = clsOf(r.size), size = sizes[cls], space = 0.25 * size;
    const segments: Segment[] = [];
    r.words.forEach((o, i) => {
      const prev = segments[segments.length - 1], gap = i ? o.box.x - (r.words[i - 1].box.x + r.words[i - 1].box.w) : 0;
      if (prev && gap <= 2.5 * space) { prev.x1 = o.box.x + o.box.w; prev.text += ` ${o.text}`; prev.last = i; }
      else segments.push({ x0: o.box.x, x1: o.box.x + o.box.w, text: o.text, first: i, last: i });
    });
    return {
      src: r.src, x0: r.x0, x1: r.x1, baseline: r.baseline, size, cls, bold: r.bold,
      heading: (cls !== body && sizes[cls] > sizes[body]) || (r.bold && !mostlyBold),
      marker: MARKER.test(r.words[0].text), justified: false, segments,
    };
  });

  // two lines on top of each other (OCR read one band as two) would print over each other: push the lower one down.
  // Only when their words really overlap: two lines that merely sit close (small print under a big name, a box number
  // under a heading) are drawn where the scan has them, or the push carries their pictures onto the rules below.
  const gap = (l: LayoutLine) => (1.15 * l.size) / ROW_TO_SIZE; // size is a row height: 1.15 em of type
  const area = (b: Box) => b.w * b.h, cover = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const onTop = (i: number, j: number) => rows[i].words.some((a) => rows[j].words.some((b) => cover(a.box, b.box) >= 0.5 * Math.min(area(a.box), area(b.box))));
  lines.forEach((l, i) => {
    lines.slice(0, i).forEach((p, j) => { if (l.x0 < p.x1 && p.x0 < l.x1 && l.baseline - p.baseline < gap(l) && onTop(i, j)) l.baseline = p.baseline + gap(l); });
  });

  // tab stops: left edges within 1.2% of the page width share one x
  const tabs = cluster(lines.flatMap((l) => l.segments.map((s) => s.x0)), () => 0.012 * pageW).map(median);
  for (const l of lines) for (const s of l.segments) {
    const w = s.x1 - s.x0, stop = tabs.reduce((best, t) => (Math.abs(t - s.x0) < Math.abs(best - s.x0) ? t : best), tabs[0]);
    if (Math.abs(stop - s.x0) <= 0.012 * pageW) { s.x0 = stop; s.x1 = stop + w; }
  }
  for (const l of lines) l.x0 = l.segments[0].x0;

  // blocks: consecutive lines closer than 1.6 x the usual pitch, overlapping in x, of one size class
  const steps = lines.slice(1).map((l, i) => l.baseline - lines[i].baseline).filter((d) => d > 0.5 * median(lines.map((x) => x.size)));
  const pitch = median(steps), groups: number[][] = [];
  lines.forEach((l, i) => {
    const g = groups[groups.length - 1], p = lines[i - 1];
    if (g && l.baseline - p.baseline < 1.6 * pitch && l.x0 < p.x1 && p.x0 < l.x1 && l.cls === p.cls && (!para || para[l.src] === para[p.src])) g.push(i);
    else groups.push([i]);
  });

  const blocks = groups.map((g): Block => {
    const ls = g.map((i) => lines[i]), em = ls[0].size, tol = 0.03 * (Math.max(...ls.map((l) => l.x1)) - Math.min(...ls.map((l) => l.x0)));
    const rights = ls.map((l) => l.x1).sort((a, b) => a - b), right = rights[Math.min(rights.length - 1, Math.floor(0.8 * rights.length))];
    const rest = ls.slice(1), left = median((rest.length ? rest : ls).map((l) => l.x0));
    ls.slice(0, -1).forEach((l) => { l.justified = ls.length > 2 && Math.abs(l.x1 - right) <= tol; });
    const body = ls.slice(0, -1), flush = body.filter((l) => l.justified).length;
    const centres = ls.map((l) => (l.x0 + l.x1) / 2), ragged = (v: number[]) => Math.max(...v) - Math.min(...v) > tol;
    const align: Align = flush >= 2 && flush > body.length / 2 ? 'justified'
      : ls.length > 1 && !ragged(centres) && ragged(ls.map((l) => l.x0)) ? 'center'
      : ls.length > 1 && !ragged(ls.map((l) => l.x1)) && ragged(ls.map((l) => l.x0)) ? 'right'
      : ls.length === 1 && ls[0].x0 > pageW * 0.1 && Math.abs(centres[0] - pageW / 2) < 0.02 * pageW ? 'center' : 'left';
    const marked = ls.filter((l) => l.marker), plain = ls.filter((l) => !l.marker);
    const hang = marked.length && plain.length ? median(plain.map((l) => l.x0)) - median(marked.map((l) => l.x0)) : 0;
    const hanging = hang > 0.5 * em ? hang : 0, first = ls[0].x0 - left;
    const diffs = ls.slice(1).map((l, i) => l.baseline - ls[i].baseline), step = median(diffs);
    if (diffs.length && diffs.every((d) => Math.abs(d - step) <= 0.2 * step)) ls.forEach((l, i) => { l.baseline = ls[0].baseline + i * step; });
    return { lines: g, align, left, right, indent: !hanging && first > em ? first : 0, hanging, pitch: step || pitch };
  });
  return { lines, tabs, blocks, sizes };
}

/** A gap this wide (em) at a stop another line also uses is a column; a smaller break is just typing, not a column. */
export const COLUMN_GAP = 2;
/**
 * The columns of one line: its segments run together wherever the break is a list marker, a label and its value or a
 * wide gap the scan left (those read as one space), and stay apart at a real column stop.
 */
export function lineColumns(line: LayoutLine, stopUse: Map<number, number>): Segment[][] {
  const em = line.size / ROW_TO_SIZE, out: Segment[][] = [];
  for (const s of line.segments) {
    const col = out[out.length - 1], prev = col?.[col.length - 1], gap = prev ? s.x0 - prev.x1 : 0;
    // a very wide gap is a layout break (a footer's two ends) whatever stop it snapped to
    const column = !!s.wall || gap >= 4 * em || (gap >= COLUMN_GAP * em && (stopUse.get(s.x0) ?? 0) >= 2);
    if (col && !column) col.push(s); else out.push([s]);
  }
  return out;
}
/** A vertical rule or a box side: `x` and the rows it spans (page pixels). */
export interface Wall { x: number; y0: number; y1: number }
/**
 * Segments cut wherever a vertical rule or box side runs between two of their words. A table's cells and the inside and
 * outside of a box are separate columns, each typed from its own scanned place: without the cut, a narrow quantity cell
 * and the item code beside it ran together as "5 9637" and the code drifted out of its column.
 * `input` is the layout's input; segment word indices count its non-empty words.
 */
export function cutAtWalls(layout: ScanLayout, input: OcrLinePx[], walls: Wall[]): ScanLayout {
  if (!walls.length) return layout;
  for (const line of layout.lines) {
    const ws = input[line.src].words.filter((o) => o.text.trim()), out: Segment[] = [];
    for (const seg of line.segments) {
      let cur: Segment = { ...seg };
      for (let k = seg.first; k < seg.last; k++) {
        const a = ws[k], b = ws[k + 1], mid = b.box.y + b.box.h / 2;
        if (!walls.some((w) => w.x > a.box.x + a.box.w && w.x < b.box.x && mid >= w.y0 && mid <= w.y1)) continue;
        out.push({ ...cur, last: k, x1: a.box.x + a.box.w, text: ws.slice(cur.first, k + 1).map((o) => o.text).join(' ') });
        cur = { x0: b.box.x, x1: seg.x1, first: k + 1, last: seg.last, text: '', wall: true };
      }
      out.push({ ...cur, text: ws.slice(cur.first, cur.last + 1).map((o) => o.text).join(' ') });
    }
    // segments the layout already split are a column too when a rule runs between them
    out.forEach((g, i) => {
      if (!i || g.wall) return;
      const a = ws[out[i - 1].last], b = ws[g.first], mid = b.box.y + b.box.h / 2;
      if (walls.some((w) => w.x > a.box.x + a.box.w && w.x < b.box.x && mid >= w.y0 && mid <= w.y1)) g.wall = true;
    });
    line.segments = out;
  }
  return layout;
}

/** How many lines start a segment at each tab stop: a stop only one line uses is not a column. */
export function stopsUsed(layout: ScanLayout): Map<number, number> {
  const use = new Map<number, number>();
  for (const l of layout.lines) for (const s of l.segments) use.set(s.x0, (use.get(s.x0) ?? 0) + 1);
  return use;
}

/** Split typed words into groups wherever a kept picture (`walls`, page pixels) sits between two of them. */
export function groupWords<T extends { box: Box }>(ws: T[], walls: Box[]): T[][] {
  const groups: T[][] = [];
  for (const w of ws) {
    const g = groups[groups.length - 1], p = g?.[g.length - 1];
    if (p && !walls.some((b) => b.x + b.w / 2 > p.box.x + p.box.w && b.x + b.w / 2 < w.box.x)) g.push(w); else groups.push([w]);
  }
  return groups;
}
