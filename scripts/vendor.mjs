// Copy runtime libraries from node_modules into public/vendor so the site loads nothing from third-party CDNs.
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';

const out = 'public/vendor';
const copy = (from, to) => { mkdirSync(to.replace(/\/[^/]+$/, ''), { recursive: true }); cpSync(from, to); };

copy('node_modules/pdfjs-dist/build/pdf.min.mjs', `${out}/pdfjs/pdf.min.mjs`);
copy('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', `${out}/pdfjs/pdf.worker.min.mjs`);
copy('node_modules/tesseract.js/dist/tesseract.min.js', `${out}/tesseract/tesseract.min.js`);
copy('node_modules/tesseract.js/dist/worker.min.js', `${out}/tesseract/worker.min.js`);
// tesseract.js only loads the *.wasm.js builds (wasm inlined); the separate .js/.wasm pairs are dead weight
for (const f of readdirSync('node_modules/tesseract.js-core')) if (/^tesseract-core.*\.wasm\.js$/.test(f)) copy(`node_modules/tesseract.js-core/${f}`, `${out}/tesseract/core/${f}`);
// Every @tesseract.js-data/* package installed is self-hosted (one file per language, fetched only when chosen), with a
// manifest of their sizes for the OCR language picker.
const ocrSizes = {};
for (const code of readdirSync('node_modules/@tesseract.js-data')) {
  const file = `node_modules/@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`;
  copy(file, `${out}/tesseract/lang/${code}.traineddata.gz`);
  ocrSizes[code] = statSync(file).size;
}
writeFileSync(`${out}/tesseract/lang/manifest.json`, JSON.stringify(ocrSizes));
copy('node_modules/jspdf/dist/jspdf.umd.min.js', `${out}/jspdf/jspdf.umd.min.js`);
// open-licence fonts for Edit PDF (picker, metric-compatible substitutes, look-alike donors): src/lib/openFonts.ts
copy('node_modules/@fontsource-variable/host-grotesk/files/host-grotesk-latin-wght-normal.woff2', `${out}/fonts/host-grotesk-latin.woff2`);
const FONT_PKGS = ['arimo', 'tinos', 'cousine', 'carlito', 'caladea', 'noto-sans', 'noto-serif', 'roboto', 'open-sans', 'lato', 'inter',
  'montserrat', 'source-serif-4', 'merriweather', 'eb-garamond', 'pt-serif', 'fira-mono', 'jetbrains-mono', 'caveat', 'noto-sans-tamil'];
for (const pkg of FONT_PKGS) {
  for (const f of readdirSync(`node_modules/@fontsource/${pkg}/files`)) {
    const subsets = pkg.startsWith('noto-s') && pkg !== 'noto-sans-tamil' ? 'latin|latin-ext|greek|cyrillic|vietnamese' : 'latin|latin-ext|tamil';
    if (new RegExp(`-(${subsets})-(400-normal|700-normal|400-italic)\\.woff2$`).test(f)) copy(`node_modules/@fontsource/${pkg}/files/${f}`, `${out}/fonts/${f}`);
  }
}
// Clean Up Scan embeds these two whole (Arial and Times metrics); pdf-lib needs WOFF, which woff.ts unwraps.
for (const pkg of ['arimo', 'tinos']) for (const subset of ['latin', 'latin-ext']) for (const w of [400, 700]) {
  const f = `${pkg}-${subset}-${w}-normal.woff`;
  copy(`node_modules/@fontsource/${pkg}/files/${f}`, `${out}/fonts/${f}`);
}

// Per-script Noto Sans for the PDF composer (src/lib/composeFonts.ts): the regular weight of every script package, listed in
// a manifest of unicode ranges so a character is drawn from the file that holds it. Latin subsets of the script packages
// are skipped (noto-sans covers them); the CJK packages ship ~100 slices each, of which a document loads only a few.
const NOTO = ['noto-sans', ...['arabic', 'hebrew', 'devanagari', 'bengali', 'tamil', 'telugu', 'kannada', 'malayalam', 'gujarati', 'gurmukhi', 'oriya', 'sinhala', 'thai', 'lao', 'khmer', 'myanmar', 'armenian', 'georgian', 'ethiopic', 'sc', 'jp', 'kr'].filter((s) => s !== 'devanagari').map((s) => `noto-sans-${s}`)];
const manifest = {};
for (const pkg of NOTO) {
  const css = readFileSync(`node_modules/@fontsource/${pkg}/400.css`, 'utf8');
  manifest[pkg] = [];
  for (const [, body] of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
    const file = body.match(/url\(\.\/files\/([^)]+?\.woff)\)/)?.[1]; // WOFF 1, not woff2: src/lib/woff.ts unwraps it to the sfnt a PDF embeds
    const range = body.match(/unicode-range:\s*([^;]+);/)?.[1];
    if (!file || !range || (pkg !== 'noto-sans' && /-(latin|latin-ext|math|symbols)-400/.test(file))) continue;
    copy(`node_modules/@fontsource/${pkg}/files/${file}`, `${out}/fonts/noto/${file}`);
    manifest[pkg].push({ f: file, r: range.split(',').map((u) => u.trim().slice(2).split('-').map((h) => parseInt(h, 16))).map(([lo, hi]) => [lo, hi ?? lo]) });
  }
}
writeFileSync(`${out}/fonts/noto/manifest.json`, JSON.stringify(manifest));
// ONNX Runtime for the on-device LLM / Whisper worker; transformers.js would otherwise fetch these from jsDelivr.
for (const ext of ['mjs', 'wasm']) copy(`node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.${ext}`, `${out}/ort/ort-wasm-simd-threaded.asyncify.${ext}`);
console.log('vendor: copied runtime libraries to', out);
