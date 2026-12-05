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
| @tesseract.js-data/* (OCR language data: English plus 43 more languages and the orientation/script detector) | Apache-2.0 (tessdata); package metadata says MIT | https://github.com/naptha/tessdata |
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
| Host Grotesk | `licenses/fonts/HostGrotesk-OFL.txt` |
| JetBrains Mono | `licenses/fonts/JetBrainsMono-OFL.txt` |
| Instrument Serif | `licenses/fonts/InstrumentSerif-OFL.txt` |
| Caveat | `licenses/fonts/Caveat-OFL.txt` |
| Arimo (text rebuilt by Clean Up Scan) | `licenses/fonts/Arimo-OFL-1.1.txt` |
| Tinos (text rebuilt by Clean Up Scan) | `licenses/fonts/Tinos-OFL-1.1.txt` |
| Noto Sans for Arabic, Hebrew, Bengali, Tamil, Telugu, Kannada, Malayalam, Gujarati, Gurmukhi, Oriya, Sinhala, Thai, Lao, Khmer, Myanmar, Armenian, Georgian, Ethiopic, Simplified Chinese, Japanese and Korean (PDF composer, `@fontsource/noto-sans-*`) | `licenses/fonts/NotoSansScripts-OFL-1.1.txt` |

When you add a dependency or a font, add it here in the same commit.

## Models (downloaded on demand from Hugging Face, never bundled)

| Model | Licence | Source |
| --- | --- | --- |
| multilingual-e5-small (ONNX build `Xenova/multilingual-e5-small`), meaning-based search in Chat | MIT | https://huggingface.co/intfloat/multilingual-e5-small |
| Qwen3 0.6B (ONNX build `onnx-community/Qwen3-0.6B-ONNX`), Standard chat and summary model | Apache-2.0 | https://huggingface.co/Qwen/Qwen3-0.6B |
| M2M-100 418M (ONNX build `Xenova/m2m100_418M`), translation between about 95 languages | MIT | https://huggingface.co/facebook/m2m100_418M |
| Florence-2 base, fine-tuned (ONNX build `onnx-community/Florence-2-base-ft`), optional second reading in Clean Up Scan | MIT | https://huggingface.co/microsoft/Florence-2-base-ft |
| Whisper base, multilingual (ONNX build `onnx-community/whisper-base`), speech to text in Audio to PDF | MIT | https://huggingface.co/openai/whisper-base |

NLLB-200 (CC-BY-NC-4.0), Llama 3.2 (Llama Community Licence) and Gemma 3 (Gemma Terms of Use) were evaluated and are
deliberately not used: their licences are not permissive.
