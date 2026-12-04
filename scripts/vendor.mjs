// Copy runtime libraries from node_modules into public/vendor so the site loads nothing from third-party CDNs.
import { cpSync, mkdirSync, readdirSync } from 'node:fs';

const out = 'public/vendor';
const copy = (from, to) => { mkdirSync(to.replace(/\/[^/]+$/, ''), { recursive: true }); cpSync(from, to); };

copy('node_modules/pdfjs-dist/build/pdf.min.mjs', `${out}/pdfjs/pdf.min.mjs`);
copy('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', `${out}/pdfjs/pdf.worker.min.mjs`);
copy('node_modules/tesseract.js/dist/tesseract.min.js', `${out}/tesseract/tesseract.min.js`);
copy('node_modules/tesseract.js/dist/worker.min.js', `${out}/tesseract/worker.min.js`);
for (const f of readdirSync('node_modules/tesseract.js-core')) if (/^tesseract-core.*\.(js|wasm)$/.test(f)) copy(`node_modules/tesseract.js-core/${f}`, `${out}/tesseract/core/${f}`);
copy('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', `${out}/tesseract/lang/eng.traineddata.gz`);
copy('node_modules/jspdf/dist/jspdf.umd.min.js', `${out}/jspdf/jspdf.umd.min.js`);
// open-licence fonts for Edit PDF (picker, metric-compatible substitutes, look-alike donors): src/lib/openFonts.ts
const FONT_PKGS = ['arimo', 'tinos', 'cousine', 'carlito', 'caladea', 'noto-sans', 'noto-serif', 'roboto', 'open-sans', 'lato', 'inter',
  'montserrat', 'source-serif-4', 'merriweather', 'eb-garamond', 'pt-serif', 'fira-mono', 'jetbrains-mono', 'caveat', 'noto-sans-tamil'];
for (const pkg of FONT_PKGS) {
  for (const f of readdirSync(`node_modules/@fontsource/${pkg}/files`)) {
    const subsets = pkg.startsWith('noto-s') && pkg !== 'noto-sans-tamil' ? 'latin|latin-ext|greek|cyrillic|vietnamese' : 'latin|latin-ext|tamil';
    if (new RegExp(`-(${subsets})-(400-normal|700-normal|400-italic)\\.woff2$`).test(f)) copy(`node_modules/@fontsource/${pkg}/files/${f}`, `${out}/fonts/${f}`);
  }
}
// ONNX Runtime for the on-device LLM / Whisper worker; transformers.js would otherwise fetch these from jsDelivr.
for (const ext of ['mjs', 'wasm']) copy(`node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.${ext}`, `${out}/ort/ort-wasm-simd-threaded.asyncify.${ext}`);
console.log('vendor: copied runtime libraries to', out);
