# Third-party notices

inkgraft is MIT-licensed (see `LICENSE`). The built site ships the following
third-party software and fonts. Each keeps its own licence; full texts are in
the package's own `LICENSE` file in `node_modules`, and font licences are
copied into `licenses/fonts/`.

## Libraries

| Package | Licence | Source |
|---|---|---|
| @cantoo/pdf-lib | MIT | https://github.com/cantoo-scribe/pdf-lib |
| pdfjs-dist (pdf.js) | Apache-2.0 | https://github.com/mozilla/pdf.js |
| tesseract.js | Apache-2.0 | https://github.com/naptha/tesseract.js |
| @tesseract.js-data/eng (English language data) | Apache-2.0 (tessdata); package metadata says MIT | https://github.com/naptha/tessdata |
| jspdf | MIT | https://github.com/parallax/jsPDF |
| jszip | MIT (dual MIT or GPL-3.0-or-later; used under MIT) | https://github.com/Stuk/jszip |
| xlsx (SheetJS Community Edition) | Apache-2.0 | https://git.sheetjs.com/SheetJS/sheetjs |
| docx | MIT | https://github.com/dolanmiu/docx |
| mammoth | BSD-2-Clause | https://github.com/mwilliamson/mammoth.js |
| pptxgenjs | MIT | https://github.com/gitbrent/PptxGenJS |
| react, react-dom | MIT | https://github.com/facebook/react |
| motion | MIT | https://github.com/motiondivision/motion |
| lucide-react | ISC | https://github.com/lucide-icons/lucide |
| clsx | MIT | https://github.com/lukeed/clsx |

UI components adapted from [React Bits](https://reactbits.dev) (Aurora,
BlurText, ShinyText, SpotlightCard) are used under the React Bits licence
(MIT + Commons Clause).

## Fonts

All fonts are under the SIL Open Font License 1.1.

| Font | Licence text |
|---|---|
| Geist | `licenses/fonts/Geist-OFL.txt` |
| Instrument Serif | `licenses/fonts/InstrumentSerif-OFL.txt` |
| Caveat | `licenses/fonts/Caveat-OFL.txt` |

When you add a dependency or a font, add it here in the same commit.

## Models (downloaded on demand from Hugging Face, never bundled)

| Model | Licence | Source |
| --- | --- | --- |
| multilingual-e5-small (ONNX build `Xenova/multilingual-e5-small`), meaning-based search in Chat | MIT | https://huggingface.co/intfloat/multilingual-e5-small |
