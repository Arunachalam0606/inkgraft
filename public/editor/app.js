// theme comes from the dashboard's saved choice (dark by default); storage can throw in private windows
try { const t = JSON.parse(localStorage.getItem('ig.theme') || '"dark"'); document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark'; }
catch { document.documentElement.dataset.theme = 'dark'; }
// self-hosted pdf.js (loaded on first open); no third-party CDNs
let pdfjsLib = null;
async function loadPdfjs() {
  if (!pdfjsLib) { pdfjsLib = await import('/vendor/pdfjs/pdf.min.mjs'); pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs'; }
  return pdfjsLib;
}
const $ = (s) => document.querySelector(s);
const SCALE = 3; // PDF raster scale: 216 dpi
const FONTS = ['Times New Roman', 'Times', 'Georgia', 'Palatino', 'Book Antiqua', 'Cambria', 'Garamond', 'Liberation Serif',
  'Baskerville', 'Hoefler Text', 'Didot', 'Optima', 'Candara', 'Gill Sans', 'Segoe UI', 'Avenir', 'Futura', 'Century Gothic',
  'Arial', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Calibri', 'Liberation Sans', 'Courier New', 'Courier'];
const state = { pages: [], undo: [], redo: [], tool: 'select', place: null, matches: [], sel: null, name: 'document', zoom: 1, group: 0 };

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.ctx = c.getContext('2d', { willReadFrequently: true });
  return c;
}
const mctx = mkCanvas(8, 8).ctx; // measuring
const tc = mkCanvas(8, 8);       // trial renders for font matching

// installed if it measures differently from at least one generic fallback
function hasFont(f) {
  const s = 'mmmmmmmmmmlliWW@#';
  return ['monospace', 'sans-serif'].some((b) => {
    mctx.font = `72px ${b}`; const a = mctx.measureText(s).width;
    mctx.font = `72px "${f}", ${b}`; return mctx.measureText(s).width !== a;
  });
}
const BUNDLED = ['Tinos', 'Arimo', 'Cousine'];
const AVAILABLE = [...new Set([...FONTS.filter(hasFont), ...BUNDLED])];
$('#font').innerHTML = '<option value="">Clone letters from scan (best)</option><option value="__font">Auto-match a font</option>' + AVAILABLE.map((f) => `<option>${f}</option>`).join('');

/* ---------- status ---------- */
function setStatus(t) { const s = $('#status'); s.hidden = !t; s.textContent = t || ''; }
let toastTimer;
function toast(t) { setStatus(t); clearTimeout(toastTimer); toastTimer = setTimeout(() => setStatus(''), 2200); }

/* ---------- loading + OCR ---------- */
let worker, ocrLabel = '';
async function ocr(canvas) {
  if (!worker) {
    setStatus('Loading text recognition…');
    // the worker is a blob, so its own root is not this page: give it whole URLs or importScripts fails
    worker = await Tesseract.createWorker('eng', 1, {
      cacheMethod: 'none',
      workerPath: `${location.origin}/vendor/tesseract/worker.min.js`, corePath: `${location.origin}/vendor/tesseract/core`, langPath: `${location.origin}/vendor/tesseract/lang`,
      logger: (m) => { if (m.status === 'recognizing text') setStatus(`${ocrLabel} · ${Math.round(m.progress * 100)}%`); },
    });
  }
  const { data } = await worker.recognize(canvas);
  return toLines(data);
}

function toLines(data) {
  const raw = data.lines || (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  const lines = raw.map((l) => {
    const words = l.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text.trim(), x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, conf: w.confidence }));
    const b = l.baseline;
    const ok = b && b.x1 > b.x0;
    return { words, len: ok ? b.x1 - b.x0 : 0, bl: ok ? { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 } : { x0: l.bbox.x0, y0: l.bbox.y1, x1: l.bbox.x1, y1: l.bbox.y1 } };
  }).filter((l) => l.words.length);
  const ang = (l) => Math.atan2(l.bl.y1 - l.bl.y0, l.bl.x1 - l.bl.x0);
  const angs = lines.filter((l) => l.len > 250).map(ang).sort((a, b) => a - b);
  const med = angs.length ? angs[angs.length >> 1] : 0;
  // short lines give noisy baselines: fall back to the page's median skew
  lines.forEach((l) => { const a = ang(l); l.angle = l.len > 250 && Math.abs(a - med) < 0.03 ? a : med; });
  return lines;
}

async function openFile(file) {
  if (!file) return;
  try {
    discardObject(); closeEditor(true); state.pages = []; state.undo = []; state.redo = []; state.sel = null;
    $('#pages').innerHTML = ''; $('#empty').hidden = true;
    state.name = file.name.replace(/\.[^.]+$/, '');
    // canvas draws with a fallback until a web font is loaded
    await Promise.all(BUNDLED.flatMap((f) => [400, 700].map((w) => document.fonts.load(`${w} 20px "${f}"`))));
    if (matchMedia('(max-width: 760px)').matches) setFull(true);
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const rasters = [];
    if (isPdf) {
      setStatus('Opening PDF…');
      await loadPdfjs();
      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false /* CVE-2024-4367: no font-code eval from untrusted PDFs */ }).promise;
      for (let i = 1; i <= pdf.numPages; i++) {
        const p = await pdf.getPage(i);
        const vp = p.getViewport({ scale: SCALE });
        const c = mkCanvas(Math.floor(vp.width), Math.floor(vp.height));
        await p.render({ canvasContext: c.ctx, viewport: vp }).promise;
        rasters.push({ canvas: c, wPt: c.width / SCALE, hPt: c.height / SCALE });
      }
    } else {
      const img = await createImageBitmap(file);
      const c = mkCanvas(img.width, img.height);
      c.ctx.drawImage(img, 0, 0);
      rasters.push({ canvas: c, wPt: img.width * 72 / 200, hPt: img.height * 72 / 200 }); // assume 200 dpi photo/scan
    }
    for (let i = 0; i < rasters.length; i++) {
      const pg = { ...rasters[i], ctx: rasters[i].canvas.ctx, lines: [] };
      state.pages.push(pg);
      mountPage(i);
    }
    for (let i = 0; i < state.pages.length; i++) {
      ocrLabel = `Reading page ${i + 1} of ${state.pages.length}`;
      setStatus(ocrLabel);
      state.pages[i].lines = await ocr(state.pages[i].canvas);
      state.pages[i].glyphs = buildGlyphs(state.pages[i]); // before any edit, so letters come from the untouched scan
      renderOverlay(i);
    }
    $('#docName').textContent = file.name; buildRail();
    toast(`Ready — ${state.pages.reduce((n, p) => n + p.lines.reduce((m, l) => m + l.words.length, 0), 0)} words found`);
    $('#exportBtn').disabled = false;
    refreshFind(); renderHistory();
  } catch (e) {
    console.error(e);
    setStatus(''); toast('Could not open this file: ' + e.message); // never a modal: it freezes the whole editor
  }
}

/* ---------- geometry + style matching ---------- */
const clampRect = (r, W, H) => {
  const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
  return { x, y, w: Math.max(1, Math.min(W, Math.ceil(r.x + r.w)) - x), h: Math.max(1, Math.min(H, Math.ceil(r.y + r.h)) - y) };
};
const unionBox = (bs) => ({ x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) });
const fontStr = (st) => `${st.weight} ${st.size}px "${st.family}"`;

function otsu(gray) {
  const hist = new Array(256).fill(0);
  gray.forEach((g) => hist[g | 0]++);
  const total = gray.length; let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; thr = t; }
  }
  return thr;
}

// glyphs only; stroke < 0 erodes (thinner), > 0 thickens — matches faded/heavy scans
function drawGlyphs(c, st, text) {
  c.save();
  c.translate(st.ox, st.oy);
  c.rotate(st.angle);
  c.scale(st.hs, 1);
  c.font = fontStr(st);
  c.textBaseline = 'alphabetic';
  c.fillStyle = st.color;
  const x = c.measureText(text).actualBoundingBoxLeft;
  c.fillText(text, x, 0);
  if (st.stroke) {
    c.lineWidth = Math.abs(st.stroke); c.lineJoin = 'round';
    if (st.stroke < 0) { c.globalCompositeOperation = 'destination-out'; c.strokeStyle = '#000'; } else c.strokeStyle = st.color;
    c.strokeText(text, x, 0);
  }
  c.restore();
}

const layer = mkCanvas(8, 8);
function drawText(ctx, st, text) {
  const m = 8 + Math.abs(st.stroke || 0);
  const tb = textBox(st, text);
  const x = Math.floor(tb.x0 - m), y = Math.floor(tb.y0 - m);
  layer.width = Math.ceil(tb.x1 - tb.x0 + 2 * m); layer.height = Math.ceil(tb.y1 - tb.y0 + 2 * m);
  layer.ctx.translate(-x, -y);
  drawGlyphs(layer.ctx, st, text);
  if (st.samples) texturize(layer, st);
  ctx.save();
  if (st.blur) ctx.filter = `blur(${st.blur}px)`;
  ctx.drawImage(layer, x, y);
  ctx.restore();
}

// Repaint glyph pixels with real stroke pixels from the scan (dark cores, faded spots, breaks),
// chosen by smooth noise so wear comes in blotches like a photocopy, not per-pixel static.
function texturize(cv, st) {
  const w = cv.width, h = cv.height, img = cv.ctx.getImageData(0, 0, w, h), d = img.data;
  const S = st.samples, n = S.length;
  const cell = Math.max(2, st.size / 24), gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
  const grid = Float32Array.from({ length: gw * gh }, Math.random);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (!d[i + 3]) continue;
    const fx = x / cell, fy = y / cell, ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy, g = iy * gw + ix;
    const smooth = (grid[g] * (1 - tx) + grid[g + 1] * tx) * (1 - ty) + (grid[g + gw] * (1 - tx) + grid[g + gw + 1] * tx) * ty;
    const v = Math.min(0.999, Math.max(0, 0.5 + (smooth - 0.5) * 1.5 + (Math.random() - 0.5) * 0.25));
    const s = S[(v ** 1.25 * n) | 0]; // slight bias to darker samples: thin glyph edges already read lighter
    d[i] = s[0]; d[i + 1] = s[1]; d[i + 2] = s[2];
  }
  cv.ctx.putImageData(img, 0, 0);
}

// scan pixels lying under the matched glyphs, near real ink (keeps in-stroke breaks, drops misalignment)
function inkSamples(st, text, r, px, gray, ink, thr) {
  tc.width = r.w; tc.height = r.h;
  tc.ctx.translate(-r.x, -r.y);
  drawGlyphs(tc.ctx, { ...st, color: '#000' }, text);
  const a = tc.ctx.getImageData(0, 0, r.w, r.h).data;
  const R = 2, tmp = new Uint8Array(ink.length), near = new Uint8Array(ink.length);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    for (let k = Math.max(0, x - R); k <= Math.min(r.w - 1, x + R); k++) if (ink[y * r.w + k]) { tmp[y * r.w + x] = 1; break; }
  }
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    for (let k = Math.max(0, y - R); k <= Math.min(r.h - 1, y + R); k++) if (tmp[k * r.w + x]) { near[y * r.w + x] = 1; break; }
  }
  const dark = [], faded = [];
  for (let i = 0; i < ink.length; i++) {
    if (a[i * 4 + 3] < 200 || !near[i]) continue;
    (gray[i] < thr ? dark : faded).push([px[i * 4], px[i * 4 + 1], px[i * 4 + 2], gray[i]]);
  }
  if (dark.length < 20) return null;
  // cap faded pixels at ~15% so imperfect alignment can't wash the text out
  for (let i = faded.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [faded[i], faded[j]] = [faded[j], faded[i]]; }
  faded.length = Math.min(faded.length, Math.round(dark.length * 0.18));
  return dark.concat(faded).sort((p, q) => p[3] - q[3]);
}

// OCR boxes on real scans are sloppy (overlap neighbours, swallow superscripts): clip to neighbours, then shrink to the ink
function refineBox(pg, words, prev, next) {
  return unionBox(words.map((w, k) => refineWord(pg, w, k ? words[k - 1] : prev, k < words.length - 1 ? words[k + 1] : next)));
}

function refineWord(pg, w, prev, next) {
  // OCR boxes often shave the outer edge of round letters: look a little wider, the cluster logic below trims back
  const m = Math.round((w.y1 - w.y0) * 0.3), mv = Math.round(m / 2); // less vertical slack: lines sit close together
  const b = { x0: w.x0 - m, y0: w.y0 - mv, x1: w.x1 + m, y1: w.y1 + mv };
  if (prev && prev.x1 > b.x0 && prev.x1 < w.x1) b.x0 = Math.max(b.x0, prev.x1 + 1);
  if (next && next.x0 < b.x1 && next.x0 > w.x0) b.x1 = Math.min(b.x1, next.x0 - 1);
  const r = clampRect({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }, pg.canvas.width, pg.canvas.height);
  const px = pg.ctx.getImageData(r.x, r.y, r.w, r.h).data;
  const gray = new Float32Array(r.w * r.h);
  let lo = 255, hi = 0;
  for (let i = 0; i < gray.length; i++) { const g = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]; gray[i] = g; lo = Math.min(lo, g); hi = Math.max(hi, g); }
  const ocrBox = { x0: Math.max(b.x0, w.x0), y0: w.y0, x1: Math.min(b.x1, w.x1), y1: w.y1 };
  if (hi - lo < 40) return ocrBox; // no clear ink: keep OCR box
  const thr = otsu(gray), ink = (x, y) => gray[y * r.w + x] < thr;
  // rows: keep the contiguous band holding the most ink inside the OCR box (drops ruled lines / stray marks above or below)
  const rows = Array.from({ length: r.h }, (_, y) => { let n = 0; for (let x = 0; x < r.w; x++) n += ink(x, y); return n; });
  let best = null, cur = null, gapRun = 0;
  rows.forEach((n, y) => {
    const inOcr = r.y + y >= w.y0 && r.y + y < w.y1; // only ink inside the OCR rows votes, so the line above/below can't win
    if (n > 1) { if (!cur) cur = { a: y, b: y, s: 0 }; cur.b = y; cur.s += inOcr ? n : 0; gapRun = 0; }
    else if (cur && ++gapRun >= 3) { if (!best || cur.s > best.s) best = cur; cur = null; }
  });
  if (cur && (!best || cur.s > best.s)) best = cur;
  if (!best) return ocrBox;
  // columns: split at word-sized gaps, keep the widest cluster (drops slivers of neighbouring words)
  const minGap = Math.max(4, Math.round((best.b - best.a + 1) * 0.3));
  const cl = []; let g = null;
  for (let x = 0; x <= r.w; x++) {
    let n = 0;
    if (x < r.w) for (let y = best.a; y <= best.b; y++) n += ink(x, y);
    if (n > 1) { if (!g) g = { a: x, b: x }; g.b = x; }
    else if (g && (x === r.w || x - g.b >= minGap)) { cl.push(g); g = null; }
  }
  if (!cl.length) return ocrBox;
  let i = cl.reduce((bi, c, k) => (c.b - c.a > cl[bi].b - cl[bi].a ? k : bi), 0), j = i;
  // faded round letters break apart ("O" -> "( )"): re-attach close pieces the OCR box says belong to this word
  const near = (c, gap) => gap < (best.b - best.a + 1) * 0.8 && r.x + (c.a + c.b) / 2 > w.x0 && r.x + (c.a + c.b) / 2 < w.x1;
  while (i > 0 && near(cl[i - 1], cl[i].a - cl[i - 1].b)) i--;
  while (j < cl.length - 1 && near(cl[j + 1], cl[j + 1].a - cl[j].b)) j++;
  return { x0: r.x + cl[i].a, y0: r.y + best.a, x1: r.x + cl[j].b + 1, y1: r.y + best.b + 1 };
}

function textBox(st, text) {
  mctx.font = fontStr(st);
  const m = mctx.measureText(text);
  const w = (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * st.hs;
  const pts = [[0, -m.actualBoundingBoxAscent], [w, -m.actualBoundingBoxAscent], [0, m.actualBoundingBoxDescent], [w, m.actualBoundingBoxDescent]]
    .map(([x, y]) => [st.ox + x * Math.cos(st.angle) - y * Math.sin(st.angle), st.oy + x * Math.sin(st.angle) + y * Math.cos(st.angle)]);
  return { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) };
}

// font size + horizontal scale so `text` in this font fills the scanned ink box
function fit(family, weight, text, wT, hT) {
  mctx.font = `${weight} 100px "${family}"`;
  const m = mctx.measureText(text);
  const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  const inkW = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  if (inkH <= 0 || inkW <= 0) return null;
  const size = 100 * hT / inkH;
  return { size, hs: Math.min(1.35, Math.max(0.75, wT / (inkW * size / 100))) };
}

function overlapScore(st, text, r, ink) {
  tc.width = r.w; tc.height = r.h; // resets context state
  tc.ctx.translate(-r.x, -r.y);
  drawGlyphs(tc.ctx, { ...st, color: '#000' }, text);
  const d = tc.ctx.getImageData(0, 0, r.w, r.h).data;
  let inter = 0, uni = 0, area = 0;
  for (let i = 0; i < ink.length; i++) {
    const a = d[i * 4 + 3] > 110, b = ink[i];
    if (a && b) inter++;
    if (a || b) uni++;
    if (a) area++;
  }
  return { score: uni ? inter / uni : 0, area };
}

// place text so its rotated ink box starts exactly at the scanned ink box's top-left
function placeAt(st, text, box) {
  const tb = textBox({ ...st, ox: 0, oy: 0 }, text);
  return { ...st, ox: box.x0 - tb.x0, oy: box.y0 - tb.y0 };
}

// un-rotate an axis-aligned ink box to get the text's true width/height
function trueSize(box, a) {
  const BW = box.x1 - box.x0, BH = box.y1 - box.y0, ca = Math.cos(a), sa = Math.abs(Math.sin(a)), c2 = ca * ca - sa * sa;
  let wT = (BW * ca - BH * sa) / c2, hT = (BH * ca - BW * sa) / c2;
  if (!(hT > BH * 0.5)) hT = BH;
  if (!(wT > 0)) wT = BW;
  return { wT, hT };
}

function analyze(pg, ln, box, text, families) {
  const W = pg.canvas.width, H = pg.canvas.height;
  const BW = box.x1 - box.x0, BH = box.y1 - box.y0;
  const pad = Math.max(2, Math.round(BH * 0.15));
  const r = clampRect({ x: box.x0 - pad, y: box.y0 - pad, w: BW + 2 * pad, h: BH + 2 * pad }, W, H);
  const px = pg.ctx.getImageData(r.x, r.y, r.w, r.h).data;
  const gray = new Float32Array(r.w * r.h);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const thr = otsu(gray);
  const ink = new Uint8Array(gray.length);
  let darkest = 255;
  for (let i = 0; i < gray.length; i++) { ink[i] = gray[i] < thr ? 1 : 0; if (gray[i] < darkest) darkest = gray[i]; }
  // ink colour: strokes minus their faintest anti-aliased edge
  const core = (darkest + 2 * thr) / 3; let cr = 0, cg = 0, cb = 0, n = 0;
  for (let i = 0; i < gray.length; i++) if (gray[i] <= core) { cr += px[i * 4]; cg += px[i * 4 + 1]; cb += px[i * 4 + 2]; n++; }
  const color = n ? `rgb(${cr / n | 0},${cg / n | 0},${cb / n | 0})` : '#222';

  // paper: median of a ring just outside the box
  const ring = 5, R = clampRect({ x: r.x - ring, y: r.y - ring, w: r.w + 2 * ring, h: r.h + 2 * ring }, W, H);
  const rp = pg.ctx.getImageData(R.x, R.y, R.w, R.h).data;
  const ch = [[], [], []];
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
    const gx = R.x + x, gy = R.y + y;
    if (gx >= r.x && gx < r.x + r.w && gy >= r.y && gy < r.y + r.h) continue;
    const i = (y * R.w + x) * 4; ch[0].push(rp[i]); ch[1].push(rp[i + 1]); ch[2].push(rp[i + 2]);
  }
  const med = (a) => a.length ? a.sort((p, q) => p - q)[a.length >> 1] : 255;
  const bg = ch.map(med);
  const bgL = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
  let v = 0, vn = 0;
  for (let i = 0; i < ch[0].length; i++) {
    const L = 0.299 * ch[0][i] + 0.587 * ch[1][i] + 0.114 * ch[2][i];
    if (Math.abs(L - bgL) < 30) { v += (L - bgL) ** 2; vn++; }
  }
  const noise = Math.min(10, Math.sqrt(vn ? v / vn : 0));

  const a = ln.angle, { wT, hT } = trueSize(box, a);
  let best = null, regular = null;
  for (const family of families) for (const weight of [400, 700]) {
    const f = fit(family, weight, text, wT, hT);
    if (!f) continue;
    const st = placeAt({ family, weight, size: f.size, hs: f.hs, angle: a, stroke: 0 }, text, box);
    const { score } = overlapScore(st, text, r, ink);
    if (weight === 400 && (!regular || score > regular.score)) regular = { ...st, score };
    if (!best || score > best.score) best = { ...st, score };
  }
  // heavy strokes cover more of the same ink, so bold always scores a little higher: take it only when it fits clearly better
  if (best && best.weight === 700 && regular && best.score < regular.score * 1.06) best = regular;
  if (!best) return { ...placeAt({ family: families[0], weight: 400, size: hT, hs: 1, angle: a, stroke: 0 }, text, box), score: 0, color, bg, noise, blur: 0.5 };

  // stroke weight: erode/thicken until rendered ink area matches the scan's
  const inkN = ink.reduce((s, v) => s + v, 0);
  let bestStroke = 0, bestDiff = Infinity;
  for (let k = -12; k <= 12; k++) {
    const stroke = k * best.size / 120;
    const { area } = overlapScore({ ...best, stroke }, text, r, ink);
    const diff = Math.abs(area - inkN);
    if (diff < bestDiff) { bestDiff = diff; bestStroke = stroke; }
  }
  const tuned = { ...best, stroke: bestStroke };
  tuned.score = overlapScore(tuned, text, r, ink).score;
  return { ...tuned, color, bg, noise, blur: Math.max(0.3, best.size / 90), samples: inkSamples(tuned, text, r, px, gray, ink, thr) };
}

function erase(ctx, r, bg, noise) {
  const img = ctx.createImageData(r.w, r.h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() + Math.random() - 1) * noise * 1.2;
    d[i] = bg[0] + n; d[i + 1] = bg[1] + n; d[i + 2] = bg[2] + n; d[i + 3] = 255;
  }
  ctx.putImageData(img, r.x, r.y);
}

/* ---------- edits ---------- */
function styleFor(pg, ln, box, text) {
  const fam = $('#font').value;
  if (!fam && pg.glyphs && pg.glyphs.font) return analyze(pg, ln, box, text, [pg.glyphs.font.family]); // clone mode: fallback letters in the page's own typeface
  return analyze(pg, ln, box, text, fam && fam !== '__font' ? [fam] : AVAILABLE);
}

/* ---------- letter cloning: reuse glyphs cut from the scan itself ---------- */
const XH = 'acemnorsuvwxz', DESC = 'gjpqy,;';
const med = (a) => { if (!a.length) return NaN; const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };

// Split a word into ink components; only trusted when there is exactly one component per character.
function segmentWord(pg, ln, w, prev, next, font) {
  if (!w.text || w.text.length > 24 || !(w.conf >= 80)) return null;
  const W = pg.canvas.width, H = pg.canvas.height;
  const b = refineWord(pg, w, prev, next), pad = 3;
  const r = clampRect({ x: b.x0 - pad, y: b.y0 - pad, w: b.x1 - b.x0 + 2 * pad, h: b.y1 - b.y0 + 2 * pad }, W, H);
  const px = pg.ctx.getImageData(r.x, r.y, r.w, r.h).data, n = r.w * r.h;
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const sorted = Float32Array.from(gray).sort();
  const bgL = sorted[(n * 0.9) | 0], thr = otsu(gray);
  if (bgL - sorted[(n * 0.02) | 0] < 50 || !w.text.trim()) return null;
  const chars = [...w.text];
  // ink fragments at one threshold; faded print breaks letters into several of these
  const lab = new Int32Array(n).fill(-1);
  let frags = [];
  for (let i0 = 0; i0 < n; i0++) {
    if (gray[i0] >= thr || lab[i0] >= 0) continue;
    const c = { x0: r.w, y0: r.h, x1: 0, y1: 0, pix: [] }, id = frags.length, stack = [i0];
    lab[i0] = id;
    while (stack.length) {
      const i = stack.pop(), x = i % r.w, y = (i / r.w) | 0;
      c.pix.push(i); c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x + 1); c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y + 1);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= r.w || yy >= r.h) continue;
        const j = yy * r.w + xx;
        if (lab[j] < 0 && gray[j] < thr) { lab[j] = id; stack.push(j); }
      }
    }
    frags.push(c);
  }
  frags = frags.filter((c) => c.pix.length >= 3).sort((p, q) => (p.x0 + p.x1) - (q.x0 + q.x1));
  // fragments stacked in one column belong together (i/j dots, horizontal breaks)
  const cols = [];
  for (const c of frags) {
    const m = cols.find((m) => Math.min(m.x1, c.x1) - Math.max(m.x0, c.x0) > 0.6 * Math.min(m.x1 - m.x0, c.x1 - c.x0));
    if (m) { m.parts.push(c); m.pix.push(...c.pix); m.x0 = Math.min(m.x0, c.x0); m.x1 = Math.max(m.x1, c.x1); m.y0 = Math.min(m.y0, c.y0); m.y1 = Math.max(m.y1, c.y1); }
    else { c.parts = [c]; cols.push({ ...c, pix: [...c.pix] }); cols[cols.length - 1].parts = [c]; }
  }
  cols.sort((p, q) => p.x0 - q.x0);
  if (cols.length < chars.length) return null; // touching letters: can't split safely

  // where each letter should be, from the page font fitted onto this word
  const a = ln.angle, ca = Math.cos(a), { wT, hT } = trueSize(b, a);
  const f = fit(font.family, font.weight, w.text, wT, hT);
  if (!f) return null;
  const st = placeAt({ family: font.family, weight: font.weight, size: f.size, hs: f.hs, angle: a, stroke: 0 }, w.text, b);
  mctx.font = fontStr(st);
  const L = mctx.measureText(w.text).actualBoundingBoxLeft;
  const ext = chars.map((ch, k) => {
    const pen = L + mctx.measureText(w.text.slice(0, k)).width, m = mctx.measureText(ch);
    return [st.ox - r.x + (pen - m.actualBoundingBoxLeft) * st.hs * ca, st.ox - r.x + (pen + m.actualBoundingBoxRight) * st.hs * ca];
  });
  const want = ext.slice(1).map((e, k) => (ext[k][1] + e[0]) / 2);
  // choose cuts between fragments that best match the expected letter boundaries (DP over cut positions)
  const C = cols.length, K = chars.length - 1;
  const cut = cols.slice(1).map((c, i) => (cols[i].x1 + c.x0) / 2);
  let choice = [];
  if (K > 0) {
    const dp = Array.from({ length: K }, () => new Float64Array(C - 1).fill(Infinity)), from = Array.from({ length: K }, () => new Int32Array(C - 1));
    for (let i = 0; i < C - 1; i++) dp[0][i] = Math.abs(cut[i] - want[0]);
    for (let k = 1; k < K; k++) for (let i = k; i < C - 1; i++) for (let j = k - 1; j < i; j++) {
      const v = dp[k - 1][j] + Math.abs(cut[i] - want[k]);
      if (v < dp[k][i]) { dp[k][i] = v; from[k][i] = j; }
    }
    let bi = -1, bv = Infinity;
    for (let i = K - 1; i < C - 1; i++) if (dp[K - 1][i] < bv) { bv = dp[K - 1][i]; bi = i; }
    if (bi < 0) return null;
    for (let k = K - 1; k >= 0; k--) { choice[k] = bi; bi = from[k][bi]; }
    const tol = 0.3 * (ext[ext.length - 1][1] - ext[0][0]) / chars.length;
    if (choice.some((ci, k) => Math.abs(cut[ci] - want[k]) > tol)) return null; // letters don't line up: skip this word
  }
  const merged = [];
  let start = 0;
  [...choice.map((ci) => ci + 1), C].forEach((end) => {
    let g = cols.slice(start, end);
    // drop stray specks (neighbour punctuation, dirt) sitting beside the letter body
    const big = g.reduce((m, c) => (c.pix.length > m.pix.length ? c : m), g[0]);
    g = g.filter((c) => c === big || c.pix.length > 0.12 * big.pix.length || (c.x1 > big.x0 && c.x0 < big.x1));
    // and specks floating above/below the body (dirt), unless the letter really has a dot
    if (!/[ij:;!?%"'’“”]/.test(chars[merged.length])) {
      const parts = g.flatMap((c) => c.parts), body = parts.reduce((m, c) => (c.pix.length > m.pix.length ? c : m), parts[0]);
      const keep = parts.filter((c) => c === body || c.pix.length > 0.1 * body.pix.length || (c.y1 > body.y0 && c.y0 < body.y1));
      g = [{ pix: keep.flatMap((c) => c.pix), x0: Math.min(...keep.map((c) => c.x0)), x1: Math.max(...keep.map((c) => c.x1)), y0: Math.min(...keep.map((c) => c.y0)), y1: Math.max(...keep.map((c) => c.y1)) }];
    }
    merged.push({ pix: g.flatMap((c) => c.pix), x0: Math.min(...g.map((c) => c.x0)), x1: Math.max(...g.map((c) => c.x1)), y0: Math.min(...g.map((c) => c.y0)), y1: Math.max(...g.map((c) => c.y1)) });
    start = end;
  });
  // shape check: each cut-out letter vs the template letter at the same spot (rejects half-letters / wrong cuts)
  tc.width = r.w; tc.height = r.h;
  tc.ctx.translate(-r.x, -r.y);
  drawGlyphs(tc.ctx, { ...st, color: '#000' }, w.text);
  const tm = tc.ctx.getImageData(0, 0, r.w, r.h).data;
  merged.forEach((g, k) => {
    const xa = Math.floor(ext[k][0]) - 1, xb = Math.ceil(ext[k][1]) + 1, mine = new Uint8Array(n);
    g.pix.forEach((i) => { mine[i] = 1; });
    let inter = 0, uni = 0;
    for (let i = 0; i < n; i++) {
      const x = i % r.w, t = x >= xa && x <= xb && tm[i * 4 + 3] > 110;
      if (t && mine[i]) inter++;
      if (t || mine[i]) uni++;
    }
    g.q = uni ? inter / uni : 0;
  });
  // grow each letter back out over its faint edges (pixels clearly darker than paper), nearest letter wins
  const own = new Int32Array(n).fill(-1);
  merged.forEach((c, k) => c.pix.forEach((i) => { own[i] = k; }));
  for (let it = 0; it < 4; it++) {
    const add = [];
    for (let i = 0; i < n; i++) {
      if (own[i] >= 0 || gray[i] > bgL - 12) continue;
      const x = i % r.w;
      const k = (x > 0 && own[i - 1] >= 0) ? own[i - 1] : (x < r.w - 1 && own[i + 1] >= 0) ? own[i + 1] : (i >= r.w && own[i - r.w] >= 0) ? own[i - r.w] : (i + r.w < n && own[i + r.w] >= 0) ? own[i + r.w] : -1;
      if (k >= 0) add.push(i, k);
    }
    if (!add.length) break;
    for (let j = 0; j < add.length; j += 2) {
      const i = add[j], c = merged[add[j + 1]], x = i % r.w, y = (i / r.w) | 0;
      own[i] = add[j + 1]; c.pix.push(i);
      c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x + 1); c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y + 1);
    }
  }
  merged.forEach((c, k) => { c.c = chars[k]; });
  return { r, comps: merged, gray, px, bgL, thr };
}

function buildGlyphs(pg) {
  const words = [], gaps = [], spaces = [], ratios = [];
  // page typeface (only used to predict letter positions): vote over a few clean, long words
  const votes = new Map();
  pg.lines.flatMap((ln) => ln.words.map((w, wi) => ({ ln, w, wi }))).filter(({ w }) => w.conf >= 90 && /^[A-Za-z]{5,}$/.test(w.text)).slice(0, 6).forEach(({ ln, w, wi }) => {
    const st = analyze(pg, ln, refineWord(pg, w, ln.words[wi - 1], ln.words[wi + 1]), w.text, AVAILABLE);
    const key = `${st.weight}|${st.family}`;
    votes.set(key, (votes.get(key) || 0) + st.score);
  });
  const top = [...votes].sort((p, q) => q[1] - p[1])[0];
  const font = top ? { weight: +top[0].split('|')[0], family: top[0].split('|')[1] } : { weight: 400, family: AVAILABLE[0] };
  for (const ln of pg.lines) {
    const tan = Math.tan(ln.angle);
    let prevSeg = null;
    ln.words.forEach((w, wi) => {
      const s = segmentWord(pg, ln, w, ln.words[wi - 1], ln.words[wi + 1], font);
      if (!s) { prevSeg = null; return; }
      const xh = s.comps.filter((c) => XH.includes(c.c)).map((c) => c.y1 - c.y0);
      const tall = s.comps.filter((c) => /[A-Z0-9]/.test(c.c)).map((c) => c.y1 - c.y0);
      if (xh.length && tall.length) ratios.push(med(xh) / med(tall));
      // baseline through bottoms of non-descender letters, following the page tilt
      const x0ref = s.r.x + s.comps[0].x0;
      const b0 = med(s.comps.filter((c) => !DESC.includes(c.c)).map((c) => s.r.y + c.y1 - tan * (s.r.x + c.x0 - x0ref)));
      // stroke weight: mean horizontal ink run length
      const runs = [];
      for (const c of s.comps) for (let y = c.y0; y < c.y1; y++) {
        let run = 0;
        for (let x = c.x0; x <= c.x1; x++) {
          if (x < c.x1 && s.gray[y * s.r.w + x] < s.thr) run++; else if (run) { runs.push(run); run = 0; }
        }
      }
      const rec = { w, s, ln, tan, xh, tall, x0ref, b0, run: runs.reduce((t, v) => t + v, 0) / (runs.length || 1) }; // mean: the 3x raster quantises medians
      words.push(rec);
      if (prevSeg) spaces.push({ a: prevSeg, b: rec });
      prevSeg = rec;
    });
  }
  const R = ratios.length ? med(ratios) : 0.66; // x-height / cap-height for this typeface
  const map = new Map();
  for (const rec of words) {
    const { s } = rec;
    const T = rec.xh.length ? med(rec.xh) : rec.tall.length ? med(rec.tall) * R : NaN;
    if (!(T > 4)) continue;
    rec.T = T;
    rec.w.seg = { T, b0: rec.b0, x0ref: rec.x0ref, tan: rec.tan, stroke: rec.run / T };
    for (let k = 0; k + 1 < s.comps.length; k++) gaps.push((s.comps[k + 1].x0 - s.comps[k].x1) / T);
    // ink colour of this word: average of its darkest fifth
    const inkPix = s.comps.flatMap((c) => c.pix).sort((a, b) => s.gray[a] - s.gray[b]);
    const core = inkPix.slice(0, Math.max(1, inkPix.length / 5 | 0));
    const col = [0, 1, 2].map((ch) => core.reduce((t, i) => t + s.px[i * 4 + ch], 0) / core.length);
    const coreL = core.reduce((t, i) => t + s.gray[i], 0) / core.length;
    rec.coreL = coreL;
    for (const c of s.comps) {
      const gw = c.x1 - c.x0 + 2, gh = c.y1 - c.y0 + 2, cv = mkCanvas(gw, gh), img = cv.ctx.createImageData(gw, gh);
      const mine = new Set(c.pix);
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const sx = c.x0 - 1 + x, sy = c.y0 - 1 + y;
        if (sx < 0 || sy < 0 || sx >= s.r.w || sy >= s.r.h) continue;
        const i = sy * s.r.w + sx;
        // own pixels, plus the faint anti-aliased halo next to them (never a neighbouring letter's ink)
        let ok = mine.has(i);
        if (!ok && s.gray[i] >= s.thr) for (let d = -1; d <= 1 && !ok; d++) for (let e = -1; e <= 1 && !ok; e++) ok = mine.has(i + d * s.r.w + e);
        if (!ok) continue;
        const a = Math.max(0, Math.min(1, (s.bgL - s.gray[i]) / (s.bgL - coreL)));
        const o = (y * gw + x) * 4;
        img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = a * 255;
      }
      cv.ctx.putImageData(img, 0, 0);
      const gx = s.r.x + c.x0 - 1, gy = s.r.y + c.y0 - 1;
      const g = { rec, q: c.q, c: c.c, cv, w: gw, h: gh, top: gy - (rec.b0 + rec.tan * (gx - rec.x0ref)), T, stroke: rec.run / T, conf: rec.w.conf };
      if (!map.has(c.c)) map.set(c.c, []);
      map.get(c.c).push(g);
    }
  }
  // bold = clearly darker ink or clearly thicker strokes than the page's typical word
  const typical = words.filter((r) => r.T);
  const medCore = med(typical.map((r) => r.coreL)), medStroke = med(typical.map((r) => r.run / r.T));
  typical.forEach((r) => { r.bold = r.coreL < medCore - 25 || r.run / r.T > medStroke * 1.3; r.w.seg.bold = r.bold; r.w.seg.coreL = r.coreL; });
  for (const list of map.values()) list.forEach((g) => { g.bold = g.rec.bold; delete g.rec; });
  // a sample much taller/wider than its siblings carries dirt or a neighbour's piece
  for (const [c, list] of map) {
    const mh = med(list.map((g) => g.h / g.T)), mw = med(list.map((g) => g.w / g.T));
    if (list.length >= 3) map.set(c, list.filter((g) => g.h / g.T < mh * 1.15 && g.w / g.T < mw * 1.25));
  }
  const sp = spaces.filter((p) => p.a.T && p.b.T).map((p) => (p.b.x0ref - (p.a.s.r.x + p.a.s.comps[p.a.s.comps.length - 1].x1)) / p.a.T);
  const medT = med(typical.map((r) => r.T));
  const G = { font, medT, map, R, minQ: 0.28, gap: 0, space: sp.length ? med(sp) : 0.45, stroke: med(words.filter((r) => r.T).map((r) => r.run / r.T)) };
  // calibrate letter spacing: rebuild real words from their own letters with no gap, compare with the scanned width
  pg.glyphs = G;
  const cal = [];
  pg.lines.forEach((ln) => ln.words.forEach((w, wi) => {
    if (!w.seg || !/^[A-Za-z0-9]{3,}$/.test(w.text)) return;
    const box = refineWord(pg, w, ln.words[wi - 1], ln.words[wi + 1]);
    const c = cloneLayout(pg, { family: font.family, weight: font.weight, size: 40, hs: 1, angle: ln.angle, ox: box.x0, oy: box.y1 }, w.text, box, w.seg);
    if (c && !c.missing) cal.push(((box.x1 - box.x0) - (c.box.x1 - c.box.x0)) / (w.text.length - 1) / w.seg.T);
  }));
  G.gap = cal.length >= 3 ? med(cal) : gaps.length ? med(gaps) : 0.08;
  return G;
}

function nearestSeg(ln, box) {
  let best = null, bd = Infinity;
  const h = box.y1 - box.y0; // OCR sometimes merges two rows into one line: only trust words at this height
  for (const w of ln.words) if (w.seg && !w.edited && Math.abs(w.y1 - box.y1) < h * 0.6) { const d = Math.abs((w.x0 + w.x1) / 2 - (box.x0 + box.x1) / 2); if (d < bd) { bd = d; best = w.seg; } }
  return best;
}

function pickGlyph(G, c, T, stroke, bold) {
  let best = null, bs = Infinity;
  for (const g of G.map.get(c) || []) {
    const ls = Math.abs(Math.log(T / g.T)), sd = Math.abs(g.stroke - stroke) / stroke;
    if (ls > 0.3 || sd > 0.25 || g.q < G.minQ || g.bold !== bold) continue; // wrong size, bold vs regular, or a badly cut letter
    const sc = ls * 4 + sd * 3 + (1 - g.q) * 4 + (100 - g.conf) / 50;
    if (sc < bs) { bs = sc; best = g; }
  }
  return best;
}

// Lay out `text` from cloned glyphs on the original word's baseline; letters not in the scan use the matched font.
function cloneLayout(pg, st, text, box, seg) {
  const G = pg.glyphs;
  if (!G || !G.map.size) return null;
  mctx.font = fontStr(st);
  const T = seg ? seg.T : G.medT;
  const tan = Math.tan(st.angle);
  const base = seg ? (x) => seg.b0 + seg.tan * (x - seg.x0ref) : (x) => st.oy + (x - st.ox) * tan;
  const stroke = seg ? seg.stroke : G.stroke, bold = seg ? !!seg.bold : false;
  let pen = box.x0, missing = 0, total = 0;
  const placed = [];
  for (const ch of text) {
    if (ch === ' ') { pen += G.space * T; continue; }
    total++;
    const g = pickGlyph(G, ch, T, stroke, bold);
    if (g) {
      const k = T / g.T;
      placed.push({ g, x: pen, y: base(pen) + g.top * k, w: g.w * k, h: g.h * k });
      pen += g.w * k + G.gap * T;
    } else {
      missing++;
      // size the stand-in letter to this page's measured cap height / x-height
      const want = /[A-Z0-9]/.test(ch) ? T / G.R : XH.includes(ch) ? T : 0;
      let fst = st; mctx.font = fontStr(st);
      let m = mctx.measureText(ch);
      if (want && m.actualBoundingBoxAscent > 0) { fst = { ...st, size: st.size * want / m.actualBoundingBoxAscent }; mctx.font = fontStr(fst); m = mctx.measureText(ch); }
      const wd = (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * st.hs;
      placed.push({ ch, st: fst, x: pen, y: base(pen) - m.actualBoundingBoxAscent, w: wd, h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, oy: base(pen) });
      pen += wd + G.gap * T;
    }
  }
  if (!placed.length || missing === total) return null;
  return {
    missing, total,
    seg: { T, b0: base(box.x0), x0ref: box.x0, tan: seg ? seg.tan : tan, stroke, bold },
    box: unionBox(placed.map((p) => ({ x0: p.x, y0: p.y, x1: p.x + p.w, y1: p.y + p.h }))),
    placed,
    drawOne(ctx, p) {
      if (p.g) ctx.drawImage(p.g.cv, p.x, p.y, p.w, p.h);
      else drawText(ctx, { ...p.st, ox: p.x, oy: p.oy }, p.ch);
    },
  };
}

const lum3 = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
// ink colour + average darkness of the text inside box
function inkTone(pg, b) {
  const r = clampRect({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }, pg.canvas.width, pg.canvas.height);
  const d = pg.ctx.getImageData(r.x, r.y, r.w, r.h).data, n = r.w * r.h;
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) gray[i] = lum3(d, i * 4);
  const thr = otsu(gray), ink = [];
  for (let i = 0; i < n; i++) if (gray[i] < thr) ink.push(i);
  if (ink.length < 20) return null;
  ink.sort((p, q) => gray[p] - gray[q]);
  const k = Math.max(1, ink.length >> 2), core = [0, 0, 0];
  for (let j = 0; j < k; j++) { const i = ink[j] * 4; core[0] += d[i] / k; core[1] += d[i + 1] / k; core[2] += d[i + 2] / k; }
  return { core, coreL: 0.299 * core[0] + 0.587 * core[1] + 0.114 * core[2], inkL: ink.reduce((s, i) => s + gray[i], 0) / ink.length, thr };
}

// Recolour a transparent text layer to the target ink colour and scale its coverage so the
// average darkness of its ink equals the original word's (cloned letters come from lighter/darker words).
function matchTone(L, t, bg) {
  const img = L.ctx.getImageData(0, 0, L.width, L.height), d = img.data, n = L.width * L.height;
  const bgL = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2], span = bgL - t.coreL;
  if (span < 10) return;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = (d[i * 4 + 3] / 255) * Math.max(0, bgL - lum3(d, i * 4)) / span;
  let f = 1;
  for (let it = 0; it < 5; it++) {
    let s = 0, c = 0;
    for (let i = 0; i < n; i++) { const v = bgL - Math.min(1, a[i] * f) * span; if (v < t.thr) { s += v; c++; } }
    if (!c) { f *= 1.5; continue; }
    f = Math.max(0.4, Math.min(4, f * (bgL - t.inkL) / Math.max(1, bgL - s / c)));
  }
  for (let i = 0; i < n; i++) { const j = i * 4; d[j] = t.core[0]; d[j + 1] = t.core[1]; d[j + 2] = t.core[2]; d[j + 3] = Math.min(1, a[i] * f) * 255; }
  L.ctx.putImageData(img, 0, 0);
}

// st: optional precomputed style (live editing reuses it per keystroke)
function applyEdit(pi, li, wi, wj, newText, group, st) {
  const pg = state.pages[pi], ln = pg.lines[li], words = ln.words.slice(wi, wj + 1);
  const oldText = words.map((w) => w.text).join(' ');
  newText = newText.replace(/\s+/g, ' ').trim();
  if (newText === oldText) return false;
  const W = pg.canvas.width, H = pg.canvas.height;
  const box = refineBox(pg, words, ln.words[wi - 1], ln.words[wj + 1]);
  st = st || styleFor(pg, ln, box, oldText);
  const pad = Math.max(3, Math.round((box.y1 - box.y0) * 0.07)); // box is ink-tight; just cover the anti-aliased halo
  const eraseR = clampRect({ x: box.x0 - pad * 0.6, y: box.y0 - pad, w: box.x1 - box.x0 + pad * 1.2, h: box.y1 - box.y0 + 2 * pad }, W, H);
  const clone = newText && !$('#font').value ? cloneLayout(pg, st, newText, box, words[0].seg || nearestSeg(ln, box)) : null;
  const nb = newText ? (clone ? clone.box : textBox(st, newText)) : null;
  const toRect = (b) => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
  const regions = [{ x0: eraseR.x, y0: eraseR.y, x1: eraseR.x + eraseR.w, y1: eraseR.y + eraseR.h }];
  if (nb) regions.push({ x0: nb.x0 - 4, y0: nb.y0 - 4, x1: nb.x1 + 4, y1: nb.y1 + 4 });

  // reflow: slide the rest of the line so spacing stays natural when the new text is longer/shorter
  const rest = [];
  for (let k = wj + 1, x = box.x1; k < ln.words.length; k++) {
    const w = ln.words[k];
    const ov = Math.min(w.y1, box.y1) - Math.max(w.y0, box.y0);
    // column gap, stray mark, or OCR "word" that is really a ruled line above/below: stays put
    if (w.x0 - x > 4 * (box.y1 - box.y0) || !/[\p{L}\p{N}]/u.test(w.text) || ov < 0.5 * Math.min(w.y1 - w.y0, box.y1 - box.y0)) break;
    rest.push(w); x = w.x1;
  }
  const dx = Math.round((nb ? nb.x1 : box.x0) - box.x1), dy = Math.round(dx * Math.tan(st.angle));
  let restR = null;
  if (rest.length && Math.abs(dx) > 1) {
    const rb = refineBox(pg, rest, { x1: box.x1 }, null), gap = rb.x0 - box.x1;
    const hp = Math.max(0, Math.min(3, gap / 2));
    restR = clampRect({ x: rb.x0 - hp, y: rb.y0 - pad, w: rb.x1 - rb.x0 + hp + 3, h: rb.y1 - rb.y0 + 2 * pad }, W, H);
    regions.push({ x0: restR.x, y0: restR.y, x1: restR.x + restR.w, y1: restR.y + restR.h });
    regions.push({ x0: restR.x + dx, y0: restR.y + dy, x1: restR.x + restR.w + dx, y1: restR.y + restR.h + dy });
  }
  const snap = clampRect(toRect(unionBox(regions)), W, H);
  const before = pg.ctx.getImageData(snap.x, snap.y, snap.w, snap.h);

  const tone = newText ? inkTone(pg, box) : null; // ink of the word being replaced, read before it is erased
  erase(pg.ctx, eraseR, st.bg, st.noise);
  if (restR) {
    const moved = pg.ctx.getImageData(restR.x, restR.y, restR.w, restR.h);
    erase(pg.ctx, restR, st.bg, st.noise);
    pg.ctx.putImageData(moved, restR.x + dx, restR.y + dy);
    rest.forEach((w) => { w.x0 += dx; w.x1 += dx; w.y0 += dy; w.y1 += dy; });
  }
  if (newText) {
    // tone-match each letter on its own: cloned letters come from different words, stand-in letters are solid
    for (const p of clone ? clone.placed : [null]) {
      const L = mkCanvas(snap.w, snap.h);
      L.ctx.translate(-snap.x, -snap.y);
      if (p) clone.drawOne(L.ctx, p); else drawText(L.ctx, st, newText);
      if (tone) matchTone(L, tone, st.bg);
      pg.ctx.drawImage(L, snap.x, snap.y);
    }
  }

  const added = newText ? [{ text: newText, x0: Math.round(nb.x0), y0: Math.round(nb.y0), x1: Math.round(nb.x1), y1: Math.round(nb.y1), edited: true, seg: clone && clone.seg }] : [];
  const removed = ln.words.splice(wi, wj - wi + 1, ...added);
  state.undo.push({ pi, li, wi, count: added.length, removed, snap, before, group, shifted: restR ? { rest, dx, dy } : null,
    label: `${oldText} → ${newText || '(deleted)'}`, font: clone ? `Cloned${clone.missing ? ` + ${clone.missing} ${st.family}` : ''}` : `${st.family}${st.weight > 500 ? ' Bold' : ''}`, score: st.score });
  return true;
}

// Lift the ink of words wi..wj off the paper and put it back moved by (dx,dy) and scaled by s (about its top-left).
function transformWords(pi, li, wi, wj, dx, dy, s, group, st, rot = 0) {
  const pg = state.pages[pi], ln = pg.lines[li], words = ln.words.slice(wi, wj + 1);
  const W = pg.canvas.width, H = pg.canvas.height;
  const box = refineBox(pg, words, ln.words[wi - 1], ln.words[wj + 1]);
  const pad = Math.max(3, Math.round((box.y1 - box.y0) * 0.07));
  const R = clampRect({ x: box.x0 - pad, y: box.y0 - pad, w: box.x1 - box.x0 + 2 * pad, h: box.y1 - box.y0 + 2 * pad }, W, H);
  const cx = R.x + R.w / 2, cy = R.y + R.h / 2, co = Math.cos(rot) * s, si = Math.sin(rot) * s;
  const map = (x, y) => [cx + dx + (x - cx) * co - (y - cy) * si, cy + dy + (x - cx) * si + (y - cy) * co];
  const bbox = (x0, y0, x1, y1) => { const p = [map(x0, y0), map(x1, y0), map(x0, y1), map(x1, y1)];
    return { x0: Math.min(...p.map((q) => q[0])), y0: Math.min(...p.map((q) => q[1])), x1: Math.max(...p.map((q) => q[0])), y1: Math.max(...p.map((q) => q[1])) }; };
  const u = unionBox([bbox(R.x, R.y, R.x + R.w, R.y + R.h), { x0: R.x, y0: R.y, x1: R.x + R.w, y1: R.y + R.h }]);
  const snap = clampRect({ x: u.x0 - 2, y: u.y0 - 2, w: u.x1 - u.x0 + 4, h: u.y1 - u.y0 + 4 }, W, H);
  const before = pg.ctx.getImageData(snap.x, snap.y, snap.w, snap.h);

  // ink -> colour + alpha so that alpha-blending it back over the paper reproduces the scan
  const img = pg.ctx.getImageData(R.x, R.y, R.w, R.h), d = img.data, n = R.w * R.h;
  const lum = (i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const bgL = 0.299 * st.bg[0] + 0.587 * st.bg[1] + 0.114 * st.bg[2];
  let lo = 255; for (let i = 0; i < n; i++) lo = Math.min(lo, lum(i * 4));
  if (bgL - lo < 20) return false; // nothing to move
  const core = [0, 0, 0]; let cn = 0;
  for (let i = 0; i < n * 4; i += 4) if (lum(i) < lo + (bgL - lo) * 0.3) { core[0] += d[i]; core[1] += d[i + 1]; core[2] += d[i + 2]; cn++; }
  for (let i = 0; i < n * 4; i += 4) {
    let a = (bgL - lum(i)) / (bgL - lo);
    a = a < 0.12 ? 0 : Math.min(1, a); // below paper noise
    d[i] = core[0] / cn; d[i + 1] = core[1] / cn; d[i + 2] = core[2] / cn; d[i + 3] = a * 255;
  }
  const cv = mkCanvas(R.w, R.h); cv.ctx.putImageData(img, 0, 0);
  erase(pg.ctx, R, st.bg, st.noise);
  pg.ctx.save(); pg.ctx.translate(cx + dx, cy + dy); pg.ctx.rotate(rot); pg.ctx.scale(s, s);
  pg.ctx.drawImage(cv, -R.w / 2, -R.h / 2);
  pg.ctx.restore();

  const moved = words.map((w) => {
    const b = bbox(w.x0, w.y0, w.x1, w.y1);
    const c = { ...w, x0: Math.round(b.x0), y0: Math.round(b.y0), x1: Math.round(b.x1), y1: Math.round(b.y1) };
    if (w.seg) { const [xr, b0] = map(w.seg.x0ref, w.seg.b0); c.seg = { ...w.seg, T: w.seg.T * s, x0ref: xr, b0, tan: Math.tan(Math.atan(w.seg.tan) + rot) }; }
    return c;
  });
  const removed = ln.words.splice(wi, words.length, ...moved);
  const text = words.map((w) => w.text).join(' ');
  state.undo.push({ pi, li, wi, count: moved.length, removed, snap, before, group, shifted: null,
    label: `${rot ? 'Rotated' : s !== 1 ? 'Resized' : 'Moved'} ${text}`,
    font: rot ? `${(rot * 180 / Math.PI).toFixed(1)}°` : s !== 1 ? `${Math.round(s * 100)}%` : `${Math.round(dx)}, ${Math.round(dy)} px`, score: st.score });
  return true;
}

function popGroup(keep) {
  const top = state.undo[state.undo.length - 1];
  const touched = new Set();
  while (top && state.undo.length && state.undo[state.undo.length - 1].group === top.group) {
    const u = state.undo.pop();
    const pg = state.pages[u.pi];
    if (keep) { // remember what is on the page now, for redo
      u.after = pg.ctx.getImageData(u.snap.x, u.snap.y, u.snap.w, u.snap.h);
      if (u.li !== null) u.added = pg.lines[u.li].words.slice(u.wi, u.wi + u.count);
      state.redo.push(u);
    }
    pg.ctx.putImageData(u.before, u.snap.x, u.snap.y);
    u.covered?.forEach(([w, text]) => { w.text = text; });
    if (u.li !== null) pg.lines[u.li].words.splice(u.wi, u.count, ...u.removed);
    if (u.shifted) u.shifted.rest.forEach((w) => { w.x0 -= u.shifted.dx; w.x1 -= u.shifted.dx; w.y0 -= u.shifted.dy; w.y1 -= u.shifted.dy; });
    touched.add(u.pi);
  }
  return touched;
}

function undo() {
  commitObject(); // a pending object is the newest step: apply it, then take it back (redo restores it)
  closeEditor(true);
  const touched = popGroup(true);
  refreshFind(); renderHistory();
  touched.forEach(renderOverlay);
}

function redo() {
  if (obj) return; // an unapplied object is a newer step; applying it here would throw the redo history away
  closeEditor(true);
  const group = state.redo.length && state.redo[state.redo.length - 1].group;
  while (state.redo.length && state.redo[state.redo.length - 1].group === group) {
    const u = state.redo.pop(), pg = state.pages[u.pi];
    pg.ctx.putImageData(u.after, u.snap.x, u.snap.y);
    u.covered?.forEach(([w]) => { w.text = ''; });
    if (u.li !== null) pg.lines[u.li].words.splice(u.wi, u.removed.length, ...u.added);
    if (u.shifted) u.shifted.rest.forEach((w) => { w.x0 += u.shifted.dx; w.x1 += u.shifted.dx; w.y0 += u.shifted.dy; w.y1 += u.shifted.dy; });
    state.undo.push(u);
  }
  refreshFind(); renderHistory();
}

/* ---------- page UI ---------- */
function mountPage(pi) {
  const pg = state.pages[pi];
  const el = document.createElement('div');
  el.className = 'page'; el.dataset.pi = pi;
  el.appendChild(pg.canvas);
  const ov = document.createElement('div'); ov.className = 'overlay';
  el.appendChild(ov);
  pg.el = el; pg.ov = ov;
  $('#pages').appendChild(el);
}

function renderOverlay(pi) {
  const pg = state.pages[pi], W = pg.canvas.width, H = pg.canvas.height;
  const hits = new Set();
  state.matches.forEach((m) => { if (m.pi === pi) for (let k = m.wi; k <= m.wj; k++) hits.add(`${m.li}:${k}`); });
  const s = state.sel;
  let html = '';
  pg.lines.forEach((ln, li) => ln.words.forEach((w, wi) => {
    if (!w.text) return;
    const sel = s && s.pi === pi && s.li === li && wi >= s.wi && wi <= s.wj;
    const cls = `word${hits.has(`${li}:${wi}`) ? ' hit' : ''}${sel ? ' sel' : ''}${w.edited ? ' edited' : ''}`;
    html += `<div class="${cls}" data-li="${li}" data-wi="${wi}" title="${esc(w.text)}" style="left:${w.x0 / W * 100}%;top:${w.y0 / H * 100}%;width:${(w.x1 - w.x0) / W * 100}%;height:${(w.y1 - w.y0) / H * 100}%"></div>`;
  }));
  pg.ov.innerHTML = html;
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function wordFromEvent(e) {
  const w = e.target.closest('.word') || document.elementFromPoint(e.clientX, e.clientY)?.closest('.word');
  return w && { pi: +w.closest('.page').dataset.pi, li: +w.dataset.li, wi: +w.dataset.wi };
}
$('#pages').addEventListener('click', (e) => {
  const t = wordFromEvent(e);
  if (!t || (ed && ed.inp.contains(e.target))) return;
  const s = state.sel;
  if (e.shiftKey && s && s.pi === t.pi && s.li === t.li) state.sel = { ...t, wi: Math.min(s.wi, t.wi), wj: Math.max(s.wj, t.wi) };
  else state.sel = { ...t, wj: t.wi };
  openEditor();
});
// double-click: edit the whole line
$('#pages').addEventListener('dblclick', (e) => {
  const t = (ed && { pi: ed.pi, li: ed.li }) || wordFromEvent(e); // 2nd click lands on the open editor
  if (!t) return;
  closeEditor(true);
  state.sel = { pi: t.pi, li: t.li, wi: 0, wj: state.pages[t.pi].lines[t.li].words.length - 1 };
  openEditor();
});

/* ---------- direct (in-place) editing with live preview ---------- */
let ed = null;
function openEditor() {
  commitObject();
  closeEditor(true, false);
  const { pi, li, wi, wj } = state.sel, pg = state.pages[pi], ln = pg.lines[li];
  const words = ln.words.slice(wi, wj + 1), orig = words.map((w) => w.text).join(' ');
  const box = refineBox(pg, words, ln.words[wi - 1], ln.words[wj + 1]);
  const st = styleFor(pg, ln, box, orig);
  const k = pg.el.clientWidth / pg.canvas.width;
  mctx.font = fontStr(st);
  // the field holds the scan's ink, not the font's em box: its ascent/descent are the ink of this very text
  const fm = mctx.measureText(orig), asc = fm.actualBoundingBoxAscent, desc = fm.actualBoundingBoxDescent, padY = st.size * 0.12;
  const lead = fm.actualBoundingBoxLeft; // drawGlyphs shifts the pen so ink starts at ox

  const inp = document.createElement('input');
  inp.className = 'inline'; inp.value = orig; inp.spellcheck = false; inp.setAttribute('aria-label', 'Edit text');
  Object.assign(inp.style, {
    left: `${st.ox * k}px`, top: `${(st.oy - asc - padY) * k}px`, height: `${(asc + desc + 2 * padY) * k}px`, lineHeight: `${(asc + desc + 2 * padY) * k}px`,
    font: `${st.weight} ${st.size * k}px "${st.family}"`, textIndent: `${lead * k}px`,
    transformOrigin: `0 ${asc * k}px`, transform: `rotate(${st.angle}rad) scaleX(${st.hs})`,
  });
  const bar = document.createElement('div');
  bar.className = 'pop';
  bar.innerHTML = `<div class="row"><span class="hint" style="margin-right:auto">${esc(st.family)}${st.weight > 500 ? ' Bold' : ''} · ${Math.round(st.score * 100)}% match<br>Enter apply · Esc cancel · drag the border to move, a corner to resize, the knob to rotate</span>
    <button class="btn small" data-act="cancel">Cancel</button><button class="btn primary small" data-act="apply">Apply</button></div>`;
  bar.style.left = `${Math.max(0, Math.min(box.x0 * k, pg.el.clientWidth - 320))}px`;
  bar.style.top = `${box.y1 * k + 14}px`;
  const frame = document.createElement('div');
  frame.className = 'tframe';
  Object.assign(frame.style, { left: `${box.x0 * k - 6}px`, top: `${box.y0 * k - 6}px`, width: `${(box.x1 - box.x0) * k + 12}px`, height: `${(box.y1 - box.y0) * k + 12}px` });
  // a transform box like desktop PDF editors: drag the border to move, a corner to resize, the top knob to rotate
  frame.innerHTML = ['t', 'r', 'b', 'l'].map((s) => `<i class="te ${s}" data-t="move"></i>`).join('')
    + ['nw', 'ne', 'sw', 'se'].map((c) => `<button class="th c ${c}" data-t="size" data-c="${c}" aria-label="Resize text from the ${c} corner"></button>`).join('')
    + '<button class="th rot" data-t="rot" title="Drag to rotate (hold Shift for 15° steps)" aria-label="Rotate text"></button>';
  pg.el.append(inp, bar, frame);
  pg.el.classList.add('editing');
  renderOverlay(pi);
  ed = { pi, li, wi, wj, orig, st, inp, bar, frame, box, k, pg_el: pg.el, live: false, raf: 0 };
  frame.addEventListener('pointerdown', startTransform);

  const fitWidth = () => { mctx.font = fontStr(st); inp.style.width = `${(mctx.measureText(inp.value).width + lead + st.size) * k}px`; };
  fitWidth();
  inp.addEventListener('input', () => { fitWidth(); cancelAnimationFrame(ed.raf); ed.raf = requestAnimationFrame(preview); });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitEditor(); }
    if (e.key === 'Escape') { e.preventDefault(); closeEditor(true); }
  });
  bar.addEventListener('click', (e) => { const a = e.target.dataset.act; if (a === 'apply') commitEditor(); if (a === 'cancel') closeEditor(true); });
  inp.focus(); inp.select();
}

// drag the ✥ / ◢ handles: live preview through the 'live' undo group, one undo step on release
function startTransform(e) {
  const mode = e.target.dataset.t;
  if (!mode || !ed) return;
  e.preventDefault(); e.stopPropagation();
  if (ed.inp.value.replace(/\s+/g, ' ').trim() !== ed.orig) { // text was changed: apply it first, then move the result
    const { pi, li, wi } = ed;
    commitEditor();
    state.sel = { pi, li, wi, wj: wi };
    openEditor();
  }
  const { pi, li, wi, wj, st, box, k, frame } = ed, x0 = e.clientX, y0 = e.clientY;
  const pr = ed.pg_el.getBoundingClientRect(), cxs = pr.left + (box.x0 + box.x1) / 2 * k, cys = pr.top + (box.y0 + box.y1) / 2 * k; // centre on screen
  const fr = { l: parseFloat(frame.style.left), t: parseFloat(frame.style.top), w: parseFloat(frame.style.width), h: parseFloat(frame.style.height) };
  // resizing keeps the opposite corner where it is, as desktop editors do
  const corner = e.target.dataset.c || 'se';
  const anchor = { x: corner.includes('w') ? box.x1 : box.x0, y: corner.includes('n') ? box.y1 : box.y0 };
  const centre = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  const ax = pr.left + anchor.x * k, ay = pr.top + anchor.y * k;
  const r0 = Math.hypot(x0 - ax, y0 - ay) || 1, a0 = Math.atan2(y0 - cys, x0 - cxs);
  let live = false, raf = 0, last = null;
  ed.inp.style.visibility = 'hidden'; ed.bar.hidden = true; frame.classList.add('drag');
  const move = (ev) => {
    if (mode === 'move') last = { dx: (ev.clientX - x0) / k, dy: (ev.clientY - y0) / k, s: 1, rot: 0 };
    else if (mode === 'size') {
      const s = Math.max(0.3, Math.min(4, Math.hypot(ev.clientX - ax, ev.clientY - ay) / r0));
      last = { dx: (centre.x - anchor.x) * (s - 1), dy: (centre.y - anchor.y) * (s - 1), s, rot: 0 };
    } else {
      // the text follows the pointer around its centre
      let rot = Math.atan2(ev.clientY - cys, ev.clientX - cxs) - a0;
      rot = Math.atan2(Math.sin(rot), Math.cos(rot));
      if (ev.shiftKey) rot = Math.round(rot / (Math.PI / 12)) * (Math.PI / 12);
      last = { dx: 0, dy: 0, s: 1, rot };
    }
    if (mode !== 'move') setStatus(mode === 'size' ? `${Math.round(last.s * 100)}%` : `${(last.rot * 180 / Math.PI).toFixed(1)}°`);
    const w = (fr.w - 12) * last.s + 12, h = (fr.h - 12) * last.s + 12;
    Object.assign(frame.style, { left: `${fr.l + (fr.w - w) / 2 + last.dx * k}px`, top: `${fr.t + (fr.h - h) / 2 + last.dy * k}px`, width: `${w}px`, height: `${h}px`, transform: `rotate(${last.rot}rad)` });
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (live) popGroup();
      live = transformWords(pi, li, wi, wj, last.dx, last.dy, last.s, 'live', st, last.rot);
    });
  };
  const up = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    setStatus('');
    cancelAnimationFrame(raf);
    if (live) popGroup();
    if (last && (Math.abs(last.dx) + Math.abs(last.dy) >= 0.5 || last.s !== 1 || last.rot)) state.redo = [], transformWords(pi, li, wi, wj, last.dx, last.dy, last.s, ++state.group, st, last.rot);
    closeEditor(false, false);
    refreshFind(); renderHistory();
    openEditor(); // keep the moved text selected for further nudges / edits
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}

function preview() {
  if (!ed) return;
  if (ed.live) { popGroup(); ed.live = false; }
  ed.live = applyEdit(ed.pi, ed.li, ed.wi, ed.wj, ed.inp.value, 'live', ed.st);
}

function commitEditor() {
  commitObject();
  if (!ed) return;
  cancelAnimationFrame(ed.raf);
  preview(); // flush the latest keystroke
  if (ed.live) { const g = ++state.group; state.undo.forEach((u) => { if (u.group === 'live') u.group = g; }); ed.live = false; }
  closeEditor(false);
  if (state.undo.some((u) => u.group === state.group)) state.redo = [];
  refreshFind(); renderHistory();
}

function closeEditor(revert, clearSel = true) {
  if (!ed) return;
  cancelAnimationFrame(ed.raf);
  if (revert && ed.live) popGroup();
  const pi = ed.pi;
  ed.inp.remove(); ed.bar.remove(); ed.frame.remove();
  state.pages[pi].el.classList.remove('editing');
  ed = null;
  if (clearSel) state.sel = null;
  renderOverlay(pi);
}

/* ---------- find & replace ---------- */
function refreshFind() {
  const q = $('#find').value, cs = $('#caseSens').checked;
  state.matches = state.pages.flatMap((pg, pi) => TextOps.findInLines(pg.lines, q, cs).map((m) => ({ ...m, pi })));
  const n = state.matches.length;
  $('#count').textContent = q.trim() ? (n ? `${n} match${n > 1 ? 'es' : ''}` : 'No matches — OCR may have read it differently; try part of the word.') : '';
  $('#replaceAll').disabled = !n;
  $('#matches').innerHTML = state.matches.map((m, i) => {
    const a = Math.max(0, m.start - 22), z = Math.min(m.text.length, m.end + 22);
    return `<li data-i="${i}"><span class="pg">p${m.pi + 1}</span><span class="ctx">${a ? '…' : ''}${esc(m.text.slice(a, m.start))}<mark>${esc(m.text.slice(m.start, m.end))}</mark>${esc(m.text.slice(m.end, z))}</span><button class="btn small" data-replace="${i}">Replace</button></li>`;
  }).join('');
  state.pages.forEach((_, i) => renderOverlay(i));
  $('#undoBtn').disabled = !state.undo.length;
}

function replaceMatches(list) {
  commitObject();
  const repl = $('#replace').value, group = ++state.group;
  state.redo = [];
  // right-to-left inside each line so earlier word indices/offsets stay valid
  const ms = [...list].sort((a, b) => a.pi - b.pi || a.li - b.li || b.start - a.start);
  const lowest = {}; let n = 0;
  for (const m of ms) {
    const key = `${m.pi}:${m.li}`;
    if (key in lowest && m.wj >= lowest[key]) continue; // overlaps a word already rewritten
    const words = state.pages[m.pi].lines[m.li].words;
    if (applyEdit(m.pi, m.li, m.wi, m.wj, TextOps.replacedSpan(words, m, repl), group)) n++;
    lowest[key] = m.wi;
  }
  refreshFind(); renderHistory();
  toast(n ? `Replaced ${n}` : 'Nothing changed');
}

$('#find').addEventListener('input', refreshFind);
$('#caseSens').addEventListener('change', refreshFind);
$('#replaceAll').onclick = () => replaceMatches(state.matches);
$('#matches').addEventListener('click', (e) => {
  const rb = e.target.closest('[data-replace]');
  if (rb) return replaceMatches([state.matches[+rb.dataset.replace]]);
  const li = e.target.closest('li');
  if (!li) return;
  const m = state.matches[+li.dataset.i];
  const el = state.pages[m.pi].ov.querySelector(`[data-li="${m.li}"][data-wi="${m.wi}"]`);
  if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
});

function renderHistory() {
  $('#history').innerHTML = [...state.undo].reverse().map((u) =>
    `<li title="Matched ${esc(u.font)} (${Math.round(u.score * 100)}% overlap)"><span class="pg">p${u.pi + 1}</span><span class="ctx">${esc(u.label)}</span><span class="pg">${esc(u.font)}</span></li>`).join('');
  $('#histHint').hidden = !!state.undo.length;
  $('#undoBtn').disabled = !state.undo.length;
  $('#redoBtn').disabled = !state.redo.length;
  renderThumbs();
}

/* ---------- export ---------- */
$('#exportBtn').onclick = () => {
  commitEditor(); // whatever is still being placed or typed belongs in the file
  const { jsPDF } = window.jspdf;
  let doc;
  state.pages.forEach((pg, i) => {
    const o = pg.wPt > pg.hPt ? 'l' : 'p';
    if (!i) doc = new jsPDF({ orientation: o, unit: 'pt', format: [pg.wPt, pg.hPt], compress: true });
    else doc.addPage([pg.wPt, pg.hPt], o);
    doc.addImage(pg.canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pg.wPt, pg.hPt);
  });
  doc.save(`${state.name}-edited.pdf`);
};

/* ---------- chrome ---------- */
const pick = () => $('#file').click();
$('#openBtn').onclick = pick; $('#openBtn2').onclick = pick;
$('#file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
$('#undoBtn').onclick = undo;
const setZoom = (z) => { commitEditor(); state.zoom = Math.min(2.5, Math.max(0.5, z)); document.documentElement.style.setProperty('--zoom', state.zoom); $('#zoomLbl').textContent = `${Math.round(state.zoom * 100)}%`; };
$('#zoomIn').onclick = () => setZoom(state.zoom + 0.15);
$('#zoomOut').onclick = () => setZoom(state.zoom - 0.15);
// a file can be dropped anywhere on the page
const release = $('#release');
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
['dragenter', 'dragover'].forEach((t) => window.addEventListener(t, (e) => { if (!hasFiles(e)) return; e.preventDefault(); release.classList.add('on'); }));
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) release.classList.remove('on'); });
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); release.classList.remove('on');
  const file = e.dataTransfer.files[0];
  if (!file) return;
  if (!/^image\/|^application\/pdf$/.test(file.type) && !/\.pdf$/i.test(file.name)) return toast('Drop a PDF or an image');
  if ((state.undo.length || obj) && !confirm('Open this file and discard your edits?')) return;
  openFile(file);
});
$('#drop').addEventListener('click', (e) => { if (!e.target.closest('button')) pick(); });
window.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
  if (!mod && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
    const t = { v: 'select', t: 'text', r: 'cover', h: 'highlight' }[e.key.toLowerCase()];
    if (t) setTool(t);
    if (e.key === 'Escape') setTool('select');
  }
  if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#find').focus(); $('#find').select(); }
});
// clicking elsewhere keeps the edit (shift-click on a word extends the selection instead)
document.addEventListener('mousedown', (e) => {
  if (!ed || ed.inp.contains(e.target) || ed.bar.contains(e.target) || ed.frame.contains(e.target)) return;
  if (e.shiftKey && e.target.closest('.word')) closeEditor(true, false);
  else commitEditor();
});

// Hand-off from Edit PDF: it posts the file once this page says it is ready (same origin only).
if (new URLSearchParams(location.search).get('from') === 'edit-pdf' && window.opener) {
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.opener) return;
    const d = e.data;
    if (!d || d.type !== 'inkgraft:file' || !(d.bytes instanceof Uint8Array) || typeof d.name !== 'string') return;
    openFile(new File([d.bytes], d.name, { type: 'application/pdf' }));
  });
  window.opener.postMessage({ type: 'inkgraft:ready' }, location.origin);
}

// Full screen: hides the side panel and, where the browser allows it (needs a tap; not iOS), the browser chrome.
function setFull(on) {
  $('.app').classList.toggle('full', on);
  const b = $('#fullBtn'), label = on ? 'Exit full screen' : 'Full screen';
  b.innerHTML = `<span aria-hidden="true">${on ? '✕' : '⤢'}</span><span class="wide"> ${label}</span>`;
  b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', on);
}
$('#fullBtn').addEventListener('click', () => {
  const on = !$('.app').classList.contains('full');
  if (on) document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) document.exitFullscreen();
  setFull(on);
});
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setFull(false); });

/* ---------- page rail ---------- */
function buildRail() {
  $('#rail').innerHTML = state.pages.map((_, i) => `<li><button data-pi="${i}" aria-label="Page ${i + 1}"><canvas></canvas><span>${i + 1}</span></button></li>`).join('');
  renderThumbs();
}
function renderThumbs() {
  document.querySelectorAll('#rail canvas').forEach((c, i) => {
    const src = state.pages[i].canvas;
    c.width = 200; c.height = Math.round(200 * src.height / src.width);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  });
}
$('#rail').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) state.pages[+b.dataset.pi].el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });

/* ---------- tools: add text, cover, highlight, image, signature ---------- */
function setTool(tool, place = null) {
  commitEditor();
  state.tool = tool; state.place = place;
  $('.app').dataset.tool = tool;
  document.querySelectorAll('#tools [data-tool]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === tool));
}

// median colour of the pixels just inside the box edge: the paper the box sits on
function paperOf(pg, r) {
  const d = pg.ctx.getImageData(r.x, r.y, r.w, r.h).data, ch = [[], [], []];
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    if (x > 2 && x < r.w - 3 && y > 2 && y < r.h - 3) continue;
    for (let k = 0; k < 3; k++) ch[k].push(d[(y * r.w + x) * 4 + k]);
  }
  return ch.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
}

// draw on a page as one undo step
function annotate(pi, rect, label, paint) {
  const pg = state.pages[pi];
  const snap = clampRect(rect, pg.canvas.width, pg.canvas.height);
  const before = pg.ctx.getImageData(snap.x, snap.y, snap.w, snap.h);
  pg.ctx.save(); paint(pg.ctx, snap, pg); pg.ctx.restore();
  state.redo = [];
  // words mostly under a cover must not show up in Find or on hover
  const covered = label !== 'Covered' ? [] : pg.lines.flatMap((l) => l.words).filter((w) => w.text &&
    Math.max(0, Math.min(w.x1, snap.x + snap.w) - Math.max(w.x0, snap.x)) * Math.max(0, Math.min(w.y1, snap.y + snap.h) - Math.max(w.y0, snap.y)) > 0.3 * (w.x1 - w.x0) * (w.y1 - w.y0))
    .map((w) => { const text = w.text; w.text = ''; return [w, text]; });
  state.undo.push({ pi, li: null, snap, before, group: ++state.group, label, font: '', score: 1, covered });
  refreshFind(); renderHistory();
}

/* ---------- pending objects: movable until applied ---------- */
// One added text, image, signature, cover or highlight at a time, in canvas px: centre, size, rotation (radians).
// Enter or a click elsewhere bakes it into the page as one undo step; Esc or Delete drops it.
let obj = null;
const spin = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const signs = (h) => [h.includes('e') ? 1 : h.includes('w') ? -1 : 0, h.includes('s') ? 1 : h.includes('n') ? -1 : 0];
const handleAt = (b, h) => { const [sx, sy] = signs(h), [x, y] = spin(sx * b.w / 2, sy * b.h / 2, b.rot); return [b.cx + x, b.cy + y]; };

// same maths as src/lib/transform.ts (this page has no build step): the opposite corner or side stays put
function resizeBox(b, h, dx, dy, lock, min) {
  const [sx, sy] = signs(h), [lx, ly] = spin(dx, dy, -b.rot);
  let w = b.w + sx * lx, ht = b.h + sy * ly;
  if (lock) {
    const k = sx && sy ? (w * b.w + ht * b.h) / (b.w ** 2 + b.h ** 2) : sx ? w / b.w : ht / b.h;
    const s = Math.max(k, min / Math.min(b.w, b.h));
    w = b.w * s; ht = b.h * s;
  } else { w = sx ? Math.max(min, w) : b.w; ht = sy ? Math.max(min, ht) : b.h; }
  const [ax, ay] = handleAt(b, (sy > 0 ? 'n' : sy < 0 ? 's' : '') + (sx > 0 ? 'w' : sx < 0 ? 'e' : ''));
  const [x, y] = spin(sx * w / 2, sy * ht / 2, b.rot);
  return { cx: ax + x, cy: ay + y, w, h: ht, rot: b.rot };
}

function clampMove(b, W, H) {
  const mx = b.rot ? 0 : b.w / 2, my = b.rot ? 0 : b.h / 2;
  const cl = (v, m, size) => Math.min(Math.max(m, size - m), Math.max(m, v));
  return { ...b, cx: cl(b.cx, mx, W), cy: cl(b.cy, my, H) };
}

const boxRect = (b) => ({ x: b.cx - b.w / 2, y: b.cy - b.h / 2, w: b.w, h: b.h });

function placeObject() {
  const { pi, box: b, view, frame, kind, draw } = obj, pg = state.pages[pi], W = pg.canvas.width, H = pg.canvas.height;
  for (const el of [view, frame]) {
    Object.assign(el.style, { left: `${(b.cx - b.w / 2) / W * 100}%`, top: `${(b.cy - b.h / 2) / H * 100}%`, width: `${b.w / W * 100}%`, height: `${b.h / H * 100}%`, transform: `rotate(${b.rot}rad)` });
  }
  view.width = Math.max(1, Math.round(b.w)); view.height = Math.max(1, Math.round(b.h));
  const ctx = view.getContext('2d');
  if (kind === 'cover') { ctx.fillStyle = `rgb(${paperOf(pg, clampRect(boxRect(b), W, H))})`; ctx.fillRect(0, 0, view.width, view.height); }
  else if (kind === 'highlight') { ctx.fillStyle = '#ffe94a'; ctx.fillRect(0, 0, view.width, view.height); }
  else draw(ctx, view.width, view.height);
}

// kind: text | image | signature | cover | highlight. Covers and highlights stay upright; text only scales evenly.
function showObject(pi, kind, box, label, draw) {
  commitObject();
  const flat = kind === 'cover' || kind === 'highlight', uniform = kind === 'text';
  const view = document.createElement('canvas');
  view.className = `objview ${kind}`;
  const frame = document.createElement('div');
  frame.className = 'tframe obj';
  frame.innerHTML = (uniform ? [] : ['n', 'e', 's', 'w']).concat('nw', 'ne', 'sw', 'se')
    .map((c) => `<button class="th ${c}" data-t="size" data-c="${c}" aria-label="Resize from the ${c} handle"></button>`).join('')
    + (flat ? '' : '<button class="th rot" data-t="rot" title="Drag to rotate (hold Shift for 15° steps)" aria-label="Rotate"></button>');
  obj = { pi, kind, box, label, draw, uniform, view, frame };
  state.pages[pi].el.append(view, frame);
  frame.addEventListener('pointerdown', dragObject);
  placeObject();
  toast('Drag to move, handles to resize. Enter applies, Esc removes.');
}

function discardObject() {
  if (!obj) return;
  obj.view.remove(); obj.frame.remove();
  obj = null;
}

function commitObject() {
  if (!obj) return;
  const { pi, kind, box: b, label, draw } = obj;
  discardObject();
  if (kind === 'cover') return annotate(pi, boxRect(b), label, (ctx, s, pg) => erase(ctx, s, paperOf(pg, s), 2));
  if (kind === 'highlight') return annotate(pi, boxRect(b), label, (ctx, s) => { ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = '#ffe94a'; ctx.fillRect(s.x, s.y, s.w, s.h); });
  const xs = ['nw', 'ne', 'sw', 'se'].map((h) => handleAt(b, h));
  const x0 = Math.min(...xs.map((p) => p[0])) - 8, y0 = Math.min(...xs.map((p) => p[1])) - 8;
  annotate(pi, { x: x0, y: y0, w: Math.max(...xs.map((p) => p[0])) + 8 - x0, h: Math.max(...xs.map((p) => p[1])) + 8 - y0 }, label, (ctx) => {
    // the same pixels the preview showed, turned about the same centre
    ctx.translate(b.cx, b.cy); ctx.rotate(b.rot); ctx.translate(-b.w / 2, -b.h / 2);
    draw(ctx, b.w, b.h);
  });
}

function dragObject(e) {
  if (!obj || e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const mode = e.target.dataset.t || 'move', h = e.target.dataset.c, mine = obj, id = e.pointerId;
  const pg = state.pages[mine.pi], W = pg.canvas.width, H = pg.canvas.height;
  const pr = pg.el.getBoundingClientRect(), k = pr.width / W;
  const at = (ev) => [(ev.clientX - pr.left) / k, (ev.clientY - pr.top) / k];
  const b = mine.box, from = at(e);
  let last = from, shift = e.shiftKey;
  const apply = () => {
    if (obj !== mine) return;
    const dx = last[0] - from[0], dy = last[1] - from[1];
    if (mode === 'move') mine.box = clampMove({ ...b, cx: b.cx + dx, cy: b.cy + dy }, W, H);
    else if (mode === 'rot') {
      const ang = (p) => Math.atan2(p[1] - b.cy, p[0] - b.cx);
      let rot = b.rot + ang(last) - ang(from);
      if (shift) rot = Math.round(rot / (Math.PI / 12)) * (Math.PI / 12);
      rot = Math.atan2(Math.sin(rot), Math.cos(rot));
      mine.box = { ...b, rot };
      setStatus(`${(rot * 180 / Math.PI).toFixed(1)}°`);
    } else {
      const [px, py] = handleAt(b, h); // the handle itself stops at the page edge
      const x = Math.min(W, Math.max(0, px + dx)), y = Math.min(H, Math.max(0, py + dy));
      const lock = mine.uniform || shift;
      mine.box = resizeBox(b, h, x - px, y - py, lock, 12);
      const pw = Math.round(mine.box.w / b.w * 100), ph = Math.round(mine.box.h / b.h * 100);
      setStatus(lock ? `${pw}%` : `${pw}% × ${ph}%`);
    }
    placeObject();
  };
  const move = (ev) => { if (ev.pointerId !== id) return; last = at(ev); shift = ev.shiftKey; apply(); };
  const key = (ev) => { if (ev.key !== 'Shift') return; shift = ev.type === 'keydown'; if (last !== from) apply(); };
  const up = (ev) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    window.removeEventListener('keydown', key); window.removeEventListener('keyup', key);
    clearTimeout(toastTimer); setStatus('');
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  window.addEventListener('keydown', key); window.addEventListener('keyup', key);
}

// a click elsewhere applies; a touch that turns into a scroll (pointercancel) does not
document.addEventListener('pointerdown', (e) => {
  if (!obj || obj.frame.contains(e.target) || e.target === $('#main')) return;
  const mine = obj;
  const done = (ev) => {
    window.removeEventListener('pointerup', done, true); window.removeEventListener('pointercancel', done, true);
    if (ev.type === 'pointerup' && obj === mine) commitObject();
  };
  window.addEventListener('pointerup', done, true); window.addEventListener('pointercancel', done, true);
}, true);
window.addEventListener('keydown', (e) => {
  if (!obj || e.metaKey || e.ctrlKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (e.key === 'Enter' && e.target.closest?.('button') && !obj.frame.contains(e.target)) return;
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (e.key === 'Enter') commitObject();
  else if (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace') discardObject();
  else if (arrow) {
    const pg = state.pages[obj.pi], step = (e.shiftKey ? 10 : 1) * pg.canvas.width / pg.el.clientWidth; // screen px
    obj.box = clampMove({ ...obj.box, cx: obj.box.cx + arrow[0] * step, cy: obj.box.cy + arrow[1] * step }, pg.canvas.width, pg.canvas.height);
    placeObject();
  } else return;
  e.preventDefault(); e.stopImmediatePropagation();
}, true);

function addText(pi, x, y) {
  const pg = state.pages[pi], G = pg.glyphs, k = pg.el.clientWidth / pg.canvas.width;
  const family = $('#font').value && $('#font').value !== '__font' ? $('#font').value : (G && G.font.family) || AVAILABLE[0];
  const size = (G && G.medT ? G.medT * 2 : pg.canvas.width / 60);
  const angle = pg.lines.length ? pg.lines[0].angle : 0;
  const inp = document.createElement('input');
  inp.className = 'newtext'; inp.setAttribute('aria-label', 'New text'); inp.dir = 'auto';
  Object.assign(inp.style, { left: `${x * k}px`, top: `${(y - size) * k}px`, font: `400 ${size * k}px "${family}"` });
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true; inp.remove();
    const text = inp.value.trim();
    if (!keep || !text) return;
    const st = { family, weight: 400, size, hs: 1, angle: 0, ox: 0, oy: 0, stroke: 0, color: '#26262a', blur: Math.max(0.3, size / 90) };
    const t = textBox(st, text), pad = 4, w0 = t.x1 - t.x0 + 2 * pad, h0 = t.y1 - t.y0 + 2 * pad;
    const [dx, dy] = spin((t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2, angle); // centre, from the baseline start at (x, y)
    showObject(pi, 'text', { cx: x + dx, cy: y + dy, w: w0, h: h0, rot: angle }, `Text: ${text}`, (ctx, w, h) => {
      const k = w / w0, big = { ...st, size: size * k, blur: st.blur * k }, b = textBox(big, text); // set again at the new size, not stretched
      drawText(ctx, { ...big, ox: (w - b.x1 - b.x0) / 2, oy: (h - b.y1 - b.y0) / 2 }, text);
    });
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); e.stopPropagation(); });
  inp.addEventListener('blur', () => finish(true));
  pg.el.append(inp);
  inp.focus();
}

$('#pages').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.page');
  if (!el || state.tool === 'select' || e.target.closest('input, .obj')) return;
  e.preventDefault();
  const pi = +el.dataset.pi, pg = state.pages[pi], pr = el.getBoundingClientRect(), k = pg.canvas.width / pr.width;
  const at = (ev) => ({ x: (ev.clientX - pr.left) * k, y: (ev.clientY - pr.top) * k });
  const a = at(e);
  if (state.tool === 'text') { setTimeout(() => addText(pi, a.x, a.y)); return; }
  const mark = document.createElement('div');
  mark.className = 'drag-rect'; el.append(mark);
  let b = a;
  const box = () => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  const move = (ev) => {
    b = at(ev); const r = box();
    Object.assign(mark.style, { left: `${r.x / k}px`, top: `${r.y / k}px`, width: `${r.w / k}px`, height: `${r.h / k}px` });
  };
  const up = (ev) => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    mark.remove();
    if (ev.type === 'pointercancel') return;
    let r = box();
    if (state.place) { // image or signature: drag sets the width, a tap uses a default
      const img = state.place, w = r.w > 20 ? r.w : pg.canvas.width * 0.25, h = w * img.height / img.width;
      r = r.w > 20 ? { x: r.x, y: r.y, w, h } : { x: a.x - w / 2, y: a.y - h / 2, w, h };
      const kind = state.tool;
      setTool('select'); // before showObject: switching tools applies whatever is pending
      showObject(pi, kind, { cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h, rot: 0 }, kind === 'signature' ? 'Signature' : 'Image', (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h));
    } else if (r.w > 4 && r.h > 4) {
      showObject(pi, state.tool, { cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h, rot: 0 }, state.tool === 'cover' ? 'Covered' : 'Highlight');
    }
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
});

$('#imageFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { setTool('image', await createImageBitmap(f)); toast('Tap or drag on the page to place it'); }
  catch { toast('That file is not an image this browser can read'); }
};

// signature pad: draw, then place like an image
const sig = $('#sigPad'), sigCtx = sig.getContext('2d');
let sigBox = null;
sig.addEventListener('pointerdown', (e) => {
  sig.setPointerCapture(e.pointerId);
  const at = (ev) => { const r = sig.getBoundingClientRect(); return [(ev.clientX - r.left) * sig.width / r.width, (ev.clientY - r.top) * sig.height / r.height]; };
  const grow = ([x, y]) => { sigBox = sigBox ? [Math.min(sigBox[0], x), Math.min(sigBox[1], y), Math.max(sigBox[2], x), Math.max(sigBox[3], y)] : [x, y, x, y]; };
  Object.assign(sigCtx, { lineWidth: 4, lineCap: 'round', lineJoin: 'round', strokeStyle: '#15213c' });
  let p = at(e); grow(p);
  const move = (ev) => { const q = at(ev); sigCtx.beginPath(); sigCtx.moveTo(...p); sigCtx.lineTo(...q); sigCtx.stroke(); p = q; grow(q); };
  const up = () => { sig.removeEventListener('pointermove', move); sig.removeEventListener('pointerup', up); sig.removeEventListener('pointercancel', up); };
  sig.addEventListener('pointermove', move); sig.addEventListener('pointerup', up); sig.addEventListener('pointercancel', up);
});
const clearSig = () => { sigCtx.clearRect(0, 0, sig.width, sig.height); sigBox = null; };
$('#sigClear').onclick = clearSig;
$('#sigCancel').onclick = () => $('#sigDialog').close();
$('#sigUse').onclick = async () => {
  if (!sigBox) return;
  const [x0, y0, x1, y1] = sigBox;
  const img = await createImageBitmap(sig, Math.max(0, x0 - 6), Math.max(0, y0 - 6), x1 - x0 + 12, y1 - y0 + 12);
  $('#sigDialog').close(); setTool('signature', img); toast('Tap or drag on the page to place it');
};

$('#tools').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const t = b.dataset.tool;
  if (!t) return;
  if (!state.pages.length) return toast('Open a scan first');
  if (t === 'image') $('#imageFile').click();
  else if (t === 'signature') { clearSig(); $('#sigDialog').showModal(); }
  else setTool(t);
});
$('#redoBtn').onclick = redo;
$('#panelBtn').onclick = () => $('#panelBtn').setAttribute('aria-expanded', $('.app').classList.toggle('panel'));
setTool('select');
