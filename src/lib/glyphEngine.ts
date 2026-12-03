// Glyph outlines for look-alike fonts: read outlines (fontkit paths), measure a font's metrics from the glyphs
// it has, morph donor glyphs to those metrics, and write a CFF (Type1C) font program. Pure: no DOM, no pdf-lib.
import type { PathCommand } from '@cantoo/fontkit';

export type Cmd =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z'];

/** A glyph in a 1000-unit em: outline commands and advance width. */
export interface Outline {
  cmds: Cmd[];
  adv: number;
}

export function outlineFromPath(commands: PathCommand[], scale: number, adv: number): Outline {
  const cmds: Cmd[] = [];
  for (const { command, args } of commands) {
    const a = args.map((v) => v * scale);
    if (command === 'moveTo') cmds.push(['M', a[0], a[1]]);
    else if (command === 'lineTo') cmds.push(['L', a[0], a[1]]);
    else if (command === 'quadraticCurveTo') cmds.push(['Q', a[0], a[1], a[2], a[3]]);
    else if (command === 'bezierCurveTo') cmds.push(['C', a[0], a[1], a[2], a[3], a[4], a[5]]);
    else cmds.push(['Z']);
  }
  return { cmds, adv };
}

/** The same outline with quadratic segments raised to (mathematically identical) cubics. */
export function toCubic(o: Outline): Outline {
  const cmds: Cmd[] = [];
  let cx = 0, cy = 0, sx = 0, sy = 0;
  for (const c of o.cmds) {
    if (c[0] === 'M') { [, cx, cy] = c; sx = cx; sy = cy; cmds.push(c); }
    else if (c[0] === 'L') { [, cx, cy] = c; cmds.push(c); }
    else if (c[0] === 'Q') {
      const [, qx, qy, x, y] = c;
      cmds.push(['C', cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y]);
      cx = x; cy = y;
    } else if (c[0] === 'C') { cx = c[5]; cy = c[6]; cmds.push(c); }
    else { cmds.push(c); cx = sx; cy = sy; }
  }
  return { cmds, adv: o.adv };
}

// ---------- geometry ----------

type Pt = [number, number];

/** Contours as polylines (curves flattened), for measuring. */
function flatten(o: Outline, steps = 12): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  let p: Pt = [0, 0];
  for (const c of o.cmds) {
    if (c[0] === 'M') { if (cur.length) out.push(cur); cur = [[c[1], c[2]]]; p = [c[1], c[2]]; }
    else if (c[0] === 'L') { p = [c[1], c[2]]; cur.push(p); }
    else if (c[0] === 'Q' || c[0] === 'C') {
      const pts: Pt[] = c[0] === 'Q' ? [p, [c[1], c[2]], [c[3], c[4]]] : [p, [c[1], c[2]], [c[3], c[4]], [c[5], c[6]]];
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        let lvl = pts;
        while (lvl.length > 1) lvl = lvl.slice(1).map((q, k) => [lvl[k][0] + (q[0] - lvl[k][0]) * t, lvl[k][1] + (q[1] - lvl[k][1]) * t] as Pt);
        cur.push(lvl[0]);
      }
      p = pts[pts.length - 1];
    } else if (cur.length) { out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  return out;
}

export function bbox(o: Outline): { x0: number; y0: number; x1: number; y1: number } | null {
  const pts = flatten(o).flat();
  if (!pts.length) return null;
  return {
    x0: Math.min(...pts.map((q) => q[0])), y0: Math.min(...pts.map((q) => q[1])),
    x1: Math.max(...pts.map((q) => q[0])), y1: Math.max(...pts.map((q) => q[1])),
  };
}

/** Filled intervals (non-zero winding) where a horizontal (axis 'y') or vertical (axis 'x') line crosses ink. */
export function scan(o: Outline, axis: 'x' | 'y', at: number): [number, number][] {
  const [u, v] = axis === 'y' ? [0, 1] : [1, 0]; // u: along the line, v: across
  const hits: { t: number; w: number }[] = [];
  for (const poly of flatten(o)) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const av = a[v], bv = b[v];
      if (av === bv || (at < Math.min(av, bv)) || at >= Math.max(av, bv)) continue;
      const t = a[u] + ((at - av) / (bv - av)) * (b[u] - a[u]);
      hits.push({ t, w: bv > av ? 1 : -1 });
    }
  }
  hits.sort((p, q) => p.t - q.t);
  const spans: [number, number][] = [];
  let wind = 0;
  let start = 0;
  for (const h of hits) {
    const was = wind;
    wind += h.w;
    if (was === 0 && wind !== 0) start = h.t;
    else if (was !== 0 && wind === 0 && h.t - start > 1e-6) spans.push([start, h.t]);
  }
  return spans;
}

const median = (xs: number[]) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : undefined;
};

export interface FontMetrics {
  cap?: number;
  xh?: number;
  asc?: number;
  desc?: number;
  /** vertical stem thickness (measured horizontally) */
  stem?: number;
  /** horizontal stroke thickness (measured vertically): with `stem`, the contrast */
  hstem?: number;
  /** tan of the italic slant (x shift per unit of height) */
  slant: number;
}

type Lookup = (ch: string) => Outline | null | undefined;

/** Measure cap height, x-height, ascender, descender, stem weights and slant from the glyphs a font has. */
export function measureMetrics(get: Lookup): FontMetrics {
  const tops = (chars: string) => median([...chars].map((c) => { const g = get(c); return g ? bbox(g)?.y1 ?? NaN : NaN; }));
  const bottoms = (chars: string) => median([...chars].map((c) => { const g = get(c); return g ? bbox(g)?.y0 ?? NaN : NaN; }));
  const cap = tops('HIEFLTZKNMXBDPR');
  const xh = tops('xzvwuy');
  const asc = tops('bdhklf');
  const desc = bottoms('pqgjy');
  const stems: number[] = [];
  for (const [chars, h] of [['lI', 0.45], ['ihnmu', 0.25], ['HLE', 0.3]] as const) {
    for (const c of chars) {
      const g = get(c);
      const ref = /[a-z]/.test(c) ? xh ?? cap : cap ?? xh;
      if (!g || !ref) continue;
      const spans = scan(g, 'y', ref * h);
      if (spans.length) stems.push(Math.min(...spans.map(([a, b]) => b - a)));
    }
    if (stems.length) break;
  }
  const hstems: number[] = [];
  for (const c of 'HoOe') {
    const g = get(c);
    const b = g && bbox(g);
    if (!g || !b) continue;
    const spans = scan(g, 'x', (b.x0 + b.x1) / 2);
    if (spans.length) hstems.push(Math.min(...spans.map(([a, z]) => z - a)));
  }
  let slant = 0;
  for (const c of 'lIH') {
    const g = get(c);
    const b = g && bbox(g);
    if (!g || !b) continue;
    const h = b.y1 - b.y0;
    const lo = scan(g, 'y', b.y0 + 0.2 * h)[0];
    const hi = scan(g, 'y', b.y0 + 0.8 * h)[0];
    if (lo && hi) { slant = (hi[0] - lo[0]) / (0.6 * h); break; }
  }
  return { cap, xh, asc, desc, stem: median(stems), hstem: median(hstems), slant };
}

/** Typical ratio of advance widths original/donor over characters both fonts have. */
export function widthRatio(orig: Lookup, donor: Lookup, chars = 'abcdeghnopsuxyzABCDEHNOSZ0123456789'): number {
  const r = [...chars].flatMap((c) => {
    const a = orig(c), b = donor(c);
    return a && b && a.adv > 0 && b.adv > 0 ? [a.adv / b.adv] : [];
  });
  return median(r) ?? 1;
}

/**
 * How alike two fonts' shapes are (0..1): ink overlap along horizontal scanlines of the glyphs both have,
 * after scaling the donor to the original's advance widths.
 */
export function shapeSimilarity(orig: Lookup, donor: Lookup, hScale: number, chars = 'aeonsdhHEOR0123'): number {
  const scores: number[] = [];
  for (const ch of chars) {
    const a = orig(ch), b = donor(ch);
    const ba = a && bbox(a), bb = b && bbox(b);
    if (!a || !b || !ba || !bb) continue;
    const top = Math.max(ba.y1, 1);
    const sy = top / Math.max(bb.y1, 1);
    let inter = 0, union = 0;
    for (let k = 1; k < 10; k++) {
      const y = (top * k) / 10;
      const sa = scan(a, 'y', y);
      const sb = scan(b, 'y', y / sy).map(([x0, x1]) => [x0 * hScale, x1 * hScale] as [number, number]);
      const len = (sp: [number, number][]) => sp.reduce((n, [x0, x1]) => n + x1 - x0, 0);
      let both = 0;
      for (const [p0, p1] of sa) for (const [q0, q1] of sb) both += Math.max(0, Math.min(p1, q1) - Math.max(p0, q0));
      inter += both;
      union += len(sa) + len(sb) - both;
    }
    if (union > 0) scores.push(inter / union);
    if (scores.length >= 8) break;
  }
  return scores.length ? scores.reduce((x, y) => x + y, 0) / scores.length : 0.5;
}

/** Fill unknown target metrics from the donor's, scaled by whatever ratio is known. */
function completeTarget(from: FontMetrics, to: FontMetrics): Required<FontMetrics> {
  const ratio = (to.cap && from.cap ? to.cap / from.cap : undefined) ?? (to.xh && from.xh ? to.xh / from.xh : undefined) ?? (to.asc && from.asc ? to.asc / from.asc : undefined) ?? 1;
  const pick = (k: 'cap' | 'xh' | 'asc' | 'desc' | 'stem' | 'hstem', d: number) => to[k] ?? (from[k] !== undefined ? from[k]! * ratio : d);
  return {
    cap: pick('cap', 700), xh: pick('xh', 500), asc: pick('asc', 750), desc: pick('desc', -200),
    stem: pick('stem', 80), hstem: pick('hstem', 70), slant: to.slant,
  };
}
const fill = (m: FontMetrics): Required<FontMetrics> => ({
  cap: m.cap ?? 700, xh: m.xh ?? 500, asc: m.asc ?? m.cap ?? 750, desc: m.desc ?? -200, stem: m.stem ?? 80, hstem: m.hstem ?? 70, slant: m.slant,
});

/**
 * Reshape a donor glyph to the target font's measured metrics: cap height / x-height / ascender / descender
 * (piecewise vertical zones), advance width ratio, stem and hairline weight (anisotropic outline offset, which
 * also sets contrast) and italic slant.
 */
export function morphGlyph(g: Outline, fromM: FontMetrics, toM: FontMetrics, hScale: number, upper: boolean): Outline {
  const from = fill(fromM);
  const to = completeTarget(fromM, toM);
  const zones: [number, number][] = upper
    ? [[from.desc, to.desc], [0, 0], [from.cap, to.cap]]
    : [[from.desc, to.desc], [0, 0], [from.xh, to.xh], [Math.max(from.asc, from.xh + 1), Math.max(to.asc, to.xh + 1)]];
  const mapY = (y: number) => {
    let i = 0;
    while (i < zones.length - 2 && y > zones[i + 1][0]) i++;
    const [a0, b0] = zones[i], [a1, b1] = zones[i + 1];
    return b0 + ((y - a0) / (a1 - a0 || 1)) * (b1 - b0);
  };
  const sy = upper ? to.cap / from.cap : to.xh / from.xh;
  const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
  const ox = clamp((to.stem - from.stem * hScale) / 2, to.stem * 0.45);
  const oy = clamp((to.hstem - from.hstem * sy) / 2, to.hstem * 0.45);

  // geometric transform of every point (on- and off-curve)
  const tf = (x: number, y: number): Pt => [(x - from.slant * y) * hScale, mapY(y)];
  const moved: Cmd[] = g.cmds.map((c) => {
    if (c[0] === 'Z') return c;
    const pts = c.slice(1) as number[];
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += 2) out.push(...tf(pts[i], pts[i + 1]));
    return [c[0], ...out] as Cmd;
  });
  const offset = offsetOutline(moved, ox, oy);
  const final: Cmd[] = offset.map((c) => {
    if (c[0] === 'Z') return c;
    const pts = c.slice(1) as number[];
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += 2) out.push(pts[i] + ox + to.slant * pts[i + 1], pts[i + 1]);
    return [c[0], ...out] as Cmd;
  });
  return { cmds: final, adv: g.adv * hScale + 2 * ox };
}

/** Move every point outward from the ink by (ox, oy) along its vertex normal (thickens/thins strokes). */
function offsetOutline(cmds: Cmd[], ox: number, oy: number): Cmd[] {
  if (Math.abs(ox) < 1e-6 && Math.abs(oy) < 1e-6) return cmds;
  // contours as flat point lists, remembering where each point lives in `cmds`
  const contours: { pts: Pt[]; refs: [number, number][] }[] = [];
  let cur: { pts: Pt[]; refs: [number, number][] } | null = null;
  cmds.forEach((c, ci) => {
    if (c[0] === 'M') { cur = { pts: [], refs: [] }; contours.push(cur); }
    if (c[0] === 'Z' || !cur) return;
    for (let k = 1; k < c.length; k += 2) { cur.pts.push([c[k] as number, c[k + 1] as number]); cur.refs.push([ci, k]); }
  });
  const area = (pts: Pt[]) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const biggest = contours.reduce<{ pts: Pt[] } | null>((m, c) => (!m || Math.abs(area(c.pts)) > Math.abs(area(m.pts)) ? c : m), null);
  const sign = biggest && area(biggest.pts) < 0 ? -1 : 1; // + : outer contours counter-clockwise (PostScript)
  const out = cmds.map((c) => [...c] as Cmd);
  for (const { pts, refs } of contours) {
    const n = pts.length;
    if (n < 3) continue;
    const distinct = (i: number, step: number) => {
      for (let k = 1; k < n; k++) {
        const j = (i + step * k + n * k) % n;
        if (Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]) > 1e-6) return pts[j];
      }
      return pts[i];
    };
    pts.forEach((p, i) => {
      const a = distinct(i, -1), b = distinct(i, 1);
      const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
      const l1 = Math.hypot(e1[0], e1[1]) || 1, l2 = Math.hypot(e2[0], e2[1]) || 1;
      const n1: Pt = [(sign * e1[1]) / l1, (-sign * e1[0]) / l1];
      const n2: Pt = [(sign * e2[1]) / l2, (-sign * e2[0]) / l2];
      let nx = n1[0] + n2[0], ny = n1[1] + n2[1];
      const ln = Math.hypot(nx, ny) || 1;
      nx /= ln; ny /= ln;
      const miter = 1 / Math.max(0.35, nx * n1[0] + ny * n1[1]);
      const [ci, k] = refs[i];
      (out[ci] as number[])[k] = p[0] + nx * miter * ox;
      (out[ci] as number[])[k + 1] = p[1] + ny * miter * oy;
    });
  }
  return out;
}

/** SVG path data (y flipped for screen) for previews. */
export function svgPath(o: Outline, dx = 0, scale = 1): string {
  const f = (x: number, y: number) => `${((x + dx) * scale).toFixed(2)} ${(-y * scale).toFixed(2)}`;
  return o.cmds.map((c) =>
    c[0] === 'M' ? `M${f(c[1], c[2])}` : c[0] === 'L' ? `L${f(c[1], c[2])}` :
    c[0] === 'Q' ? `Q${f(c[1], c[2])} ${f(c[3], c[4])}` : c[0] === 'C' ? `C${f(c[1], c[2])} ${f(c[3], c[4])} ${f(c[5], c[6])}` : 'Z',
  ).join('');
}

// ---------- CFF (Type1C) writer ----------

const q16 = (v: number) => Math.round(v * 65536) / 65536;

function csNum(v: number): number[] {
  if (Number.isInteger(v) && v >= -107 && v <= 107) return [v + 139];
  if (Number.isInteger(v) && v >= 108 && v <= 1131) { const w = v - 108; return [(w >> 8) + 247, w & 0xff]; }
  if (Number.isInteger(v) && v >= -1131 && v <= -108) { const w = -v - 108; return [(w >> 8) + 251, w & 0xff]; }
  const f = Math.round(v * 65536) | 0;
  return [255, (f >>> 24) & 0xff, (f >>> 16) & 0xff, (f >>> 8) & 0xff, f & 0xff];
}

/** Type 2 charstring: width, then rmoveto/rlineto/rrcurveto, endchar. Quadratics become exact cubics. */
export function charstring(o: Outline): Uint8Array {
  const out: number[] = [...csNum(Math.round(o.adv))];
  // the implicit closepath of Type 2 does not move the current point, so deltas run on from the last point
  let cx = 0, cy = 0;
  const rel = (x: number, y: number) => { const r = [q16(x) - cx, q16(y) - cy]; cx = q16(x); cy = q16(y); return r; };
  const op = (args: number[], code: number) => { args.forEach((a) => out.push(...csNum(q16(a)))); out.push(code); };
  for (const c of toCubic(o).cmds) {
    if (c[0] === 'M') op(rel(c[1], c[2]), 21);
    else if (c[0] === 'L') op(rel(c[1], c[2]), 5);
    else if (c[0] === 'C') op([...rel(c[1], c[2]), ...rel(c[3], c[4]), ...rel(c[5], c[6])], 8);
  }
  out.push(14);
  return Uint8Array.from(out);
}

function index(items: Uint8Array[]): Uint8Array {
  if (!items.length) return Uint8Array.of(0, 0);
  const total = items.reduce((n, x) => n + x.length, 0) + 1;
  const off = total < 0x100 ? 1 : total < 0x10000 ? 2 : total < 0x1000000 ? 3 : 4;
  const out: number[] = [items.length >> 8, items.length & 0xff, off];
  let pos = 1;
  const put = (v: number) => { for (let i = off - 1; i >= 0; i--) out.push((v >> (8 * i)) & 0xff); };
  put(pos);
  for (const it of items) { pos += it.length; put(pos); }
  for (const it of items) out.push(...it);
  return Uint8Array.from(out);
}

function dictInt(v: number, fixed = false): number[] {
  v = Math.round(v);
  if (!fixed && v >= -107 && v <= 107) return [v + 139];
  if (!fixed && v >= 108 && v <= 1131) { const w = v - 108; return [(w >> 8) + 247, w & 0xff]; }
  if (!fixed && v >= -1131 && v <= -108) { const w = -v - 108; return [(w >> 8) + 251, w & 0xff]; }
  return [29, (v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0x7f);

/** A bare CFF font (glyph 0 = .notdef is added) with custom glyph names, for /FontFile3 /Subtype /Type1C. */
export function buildCff(fontName: string, glyphs: { name: string; outline: Outline }[]): Uint8Array {
  const all = [{ name: '.notdef', outline: { cmds: [] as Cmd[], adv: 0 } }, ...glyphs];
  const boxes = all.map((g) => bbox(g.outline)).filter((b): b is NonNullable<typeof b> => !!b);
  const fb = boxes.length
    ? [Math.min(...boxes.map((b) => b.x0)), Math.min(...boxes.map((b) => b.y0)), Math.max(...boxes.map((b) => b.x1)), Math.max(...boxes.map((b) => b.y1))]
    : [0, 0, 0, 0];
  const strings = glyphs.map((g) => ascii(g.name));
  const charset = Uint8Array.from([0, ...glyphs.flatMap((_, i) => [(391 + i) >> 8, (391 + i) & 0xff])]);
  const charStrings = index(all.map((g) => charstring(g.outline)));
  const priv = Uint8Array.from([...dictInt(0), 20, ...dictInt(0), 21]); // defaultWidthX 0, nominalWidthX 0
  const top = (charsetAt: number, csAt: number, privAt: number) =>
    Uint8Array.from([...fb.flatMap((v) => dictInt(v)), 5, ...dictInt(charsetAt, true), 15, ...dictInt(csAt, true), 17,
      ...dictInt(priv.length, true), ...dictInt(privAt, true), 18]);
  const header = Uint8Array.of(1, 0, 4, 4);
  const nameIdx = index([ascii(fontName.slice(0, 127))]);
  const stringIdx = index(strings);
  const gsubrs = index([]);
  const topLen = index([top(0, 0, 0)]).length;
  const charsetAt = header.length + nameIdx.length + topLen + stringIdx.length + gsubrs.length;
  const csAt = charsetAt + charset.length;
  const privAt = csAt + charStrings.length;
  const parts = [header, nameIdx, index([top(charsetAt, csAt, privAt)]), stringIdx, gsubrs, charset, charStrings, priv];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Glyph name for a Unicode string, AGL style (uniXXXX, uniXXXXYYYY for ligatures, uXXXXX beyond the BMP). */
export function glyphName(u: string): string {
  if (u === ' ') return 'space';
  const cps = [...u].map((c) => c.codePointAt(0)!);
  if (cps.some((c) => c > 0xffff)) return cps.map((c) => `u${c.toString(16).toUpperCase().padStart(5, '0')}`).join('_');
  return `uni${cps.map((c) => c.toString(16).toUpperCase().padStart(4, '0')).join('')}`;
}
