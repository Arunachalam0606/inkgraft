# inkgraft

Private PDF tools that run entirely in your browser. Nothing you open is uploaded: every file is read, changed and saved on your own device. Once the page has loaded, the tools work offline. The optional AI models are the one thing that needs a network, once, to download.

The name is **ink** plus **graft**. When you edit a scanned or printed PDF, the new letters are cut from the document's own ink and typeface and grafted in, so the change can't be told apart from the original.

## Tools

80 tools in 10 categories, all running on your device. `src/lib/registry.ts` is the source of truth for this list and the count.

| Category | Tools |
|---|---|
| Scan & Workflow (5) | Scan Editor (edit scanned text with letters cloned from the page) · Scan Document (camera, automatic page detection, perspective correction) · Make Scanned Copy · Clean Up Scan (rebuild a scan or photo as an editable, typed PDF) · Workflow Builder (chain steps) |
| Page Management (17) | Merge · Split · Split by text · Split by bookmarks · Split by size · Compress · Organize · Rotate · Delete pages · Extract pages · Alternate & Mix · Why is my PDF big? · Split pages in half · Flip · Pages per sheet · Crop & resize · PDFs to ZIP |
| Edit & Annotate (15) | Sign · Watermark (text or image) · Page numbers · Edit PDF (edit the real text in its own font, white-out, highlight, images, signature) · Fill form · Redact · Bates numbering · Headers & footers · Flatten · PDF filters · Invert colours · Text to handwriting · PDF to handwriting · Handwriting to PDF · Thumbmark maker |
| Convert → PDF (12) | Images · Word · Excel · PowerPoint · Text · Markdown · HTML · CSV · Create PDF · Resume builder · eBook · Audio (transcribe speech to a PDF) |
| Convert → Other (13) | PDF to JPG/PNG · TIFF · Word · Excel · PowerPoint · Markdown · HTML · EPUB · PDF/A · Extract text · Extract images · Edit metadata · PDF to audio (read aloud) |
| Security & Privacy (7) | Protect (AES-256) · Remove password · Unlock PDF (remove restrictions) · File fingerprint (SHA-256/384/512, SHA-1, MD5) · Auto-redact personal data · Redaction checker · Privacy risk scanner |
| AI Tools (3) | Summarizer · Chat with PDF · Translate PDF |
| OCR & Smart (3) | Searchable PDF (OCR text layer) · Compare PDFs (pixel and text diff) · Repair PDF |
| Business (3) | GST invoice · POS bill (80 mm receipt) · GST filing prep (India) |
| Collaborate & Share (2) | Peer-to-peer file share · Collaborative whiteboard |

### Highlights

- **Edit PDF in the original font.** Click a word and type. The editor reuses the font embedded in the file. When that isn't possible it says so and asks before substituting a look-alike or a metric-compatible open font.
- **Move the pictures already in a PDF.** Drag, resize, rotate or delete them. The paint operator in the page is rewritten, so no copy stays at the old place. The editor also works on phones: one finger scrolls, two fingers zoom, a tap selects.
- **Scan Editor.** On scanned pages, new letters are cut from the scan itself and matched to the ink of the word they replace.
- **Redaction that really removes data.** Pages are rebuilt with the boxes burned in, so nothing remains under them. The redaction checker looks for text still hiding under black boxes in any PDF.
- **Live previews.** Watermarks, page numbers, headers, flips, crops, conversions and invoices show the real output while you change options.
- **Works like an app.** It has a web app manifest for installing to a home screen, a phone layout (bottom tabs, sheets) and a desktop editor shell.

## AI and models (on device)

Nothing is sent to an AI service. The AI tools run models in your browser. Some use the browser's own built-in AI where it exists (Chrome's Summarizer and Prompt APIs). The rest download an open model **once** from Hugging Face (`huggingface.co`, and its CDN `us.aws.cdn.hf.co`), cache it in the browser and run it locally. Those two hosts are the only network addition to the page's allow-list. They serve model files only, never your documents.

| Model | Used for | Download size | Licence |
|---|---|---|---|
| multilingual-e5-small | Meaning-based search in Chat, across languages | about 118 MB | MIT |
| Qwen3 0.6B (Standard) | Chat and summaries | about 570 MB (919 MB on GPUs without half-precision shaders) | Apache-2.0 |
| M2M-100 418M | Translate PDF, answers in another language, transcript translation | about 632 MB | MIT |
| Whisper base (multilingual) | Audio to PDF | about 80 MB (wasm), about 209 MB (WebGPU) | MIT |

- **The chat models need WebGPU** (a recent Chrome or Edge; check your browser's support). Without it, Chat and Summarizer use the browser's built-in AI if present, and otherwise fall back to extractive search and key-sentence summaries, which download nothing. The embedding, translation and Whisper models also run on plain WebAssembly.
- Models live in the browser's Cache Storage. Each tool's model panel shows the size and lets you delete them.
- Retrieval is hybrid: keyword ranking (BM25) fused with multilingual embeddings, so an English question can find passages written in another language.
- NLLB-200, Llama 3.2 and Gemma 3 were evaluated and left out because their licences aren't permissive. See `THIRD_PARTY_NOTICES.md`.

## Languages

- **OCR:** 45 Tesseract languages are self-hosted (no network needed), chosen per run and combinable, for example English plus Tamil. Script detection suggests a starting set for scans.
- **Interface:** English only. Translating the interface is a planned follow-up.
- **Documents:** text is handled per segment, never per document, so a page that mixes scripts is fine. The language list covers 115 languages, searchable by name and native name.
- **Translation (M2M-100)** covers most of them, in any direction. The languages in the list with **no translator** are Assamese, Tibetan, Basque, Faroese, Hawaiian, Latin, Maori, Maltese, Norwegian Nynorsk, Sanskrit, Shona, Telugu, Tajik, Turkmen and Tatar. For these, the chat model replies directly if it can, and Translate PDF can't target them. Quality on low-resource languages is weaker; Tamil to English is noticeably rough.
- **Speech:** Whisper detects the spoken language or takes one you choose, and can translate to English or, through M2M-100, to another language.
- **Writing PDFs:** composed PDFs (translations, transcripts, text, Markdown, HTML, CSV) embed a Noto Sans font per script (Latin, Greek, Cyrillic, Arabic, Hebrew, the Indic scripts, Thai, Khmer, Georgian, CJK and more), with right-to-left runs reordered.

## Privacy and security

- **No uploads.** Processing happens in the page using pdf.js, pdf-lib, Tesseract.js, transformers.js and jsPDF.
- **No third-party scripts.** Every library, worker, WebAssembly file, font and OCR language file is self-hosted under `/vendor` or bundled, copied from `node_modules` at build time (`scripts/vendor.mjs`).
- **Strict security headers** (`vercel.json`):
  - CSP: `default-src 'self'` and `script-src 'self' 'wasm-unsafe-eval'`. No inline scripts, no `eval`.
  - `connect-src` allows the app itself plus the two Hugging Face hosts above, for model files.
  - `frame-ancestors 'none'`, `object-src 'none'`, `form-action 'none'`, `nosniff`, `no-referrer`, COOP and HSTS.
- **Peer-to-peer share** goes straight between browsers. Connecting across different networks is opt-in and uses a public STUN server only to learn your public address. Files never pass through a server.
- **Per-device preferences only.** Starred tools, recent tools, reply language, model choices and the theme are kept in your browser's local storage.

## Limits

- **Translate PDF keeps the text, not the layout.** The output is a clean, re-flowed PDF (plus text and Word files), not a copy of the original page design.
- **Composed non-Latin PDFs use the regular weight only.** Bold and italic aren't applied to non-Latin text, and some Indic pre-base vowels can copy out imperfectly from PDFs composed this way.
- **Edit PDF substitutes fonts when it must.** If the original font lacks a glyph you choose between a look-alike, an open font and glyph cloning. Text in Type 3 fonts is handed off page by page, not per run.
- **Not every picture can be moved (Edit PDF).** Skewed pictures, pictures covering most of the page (scans, backgrounds), drawings made of vector lines, and pictures inside forms that hold other content are left alone. A moved picture that had a clipping path is drawn on top of the page's other content.
- **Make room (Edit PDF, added images) moves text only.** Only editable, horizontal text moves down. Vector lines, table borders, filled boxes, other images, backgrounds, non-editable text, form fields, links, annotations and your own added items never move; the editor warns when it sees ink that stays, but does not fix it. The column is judged from what sits above and below the image sideways. Text doesn't wrap beside the image, paragraphs aren't re-flowed and nothing spills onto the next page: too little space means no text moves at all. Rotated pages aren't supported. While it is on, dragging the first moved line has no visible effect on its height, because the gap under the image is kept.
- **Insert image below (convert to editable)** sets the block order. The export is typeset, not a pixel copy of the page: the order and content match.
- **Watermark and page numbers cover the characters of the font they use.** Characters it can't draw are refused with a message rather than printed as "?".
- **Strong and Extreme compression rasterise pages.** Text stops being selectable; Lossless keeps it.
- **Clean Up Scan is a reconstruction, not the original file.** Check it against the scan. Latin text is retyped in Arimo (Arial metrics) or Tinos (Times metrics), chosen per page; other scripts use Noto Sans; italics and other typefaces are not matched. OCR text is never corrected automatically: words the reader is unsure of (and most shaky digits) are typed with its best reading and listed for you to check against the original; any you do not tick is highlighted in the PDF. A switch keeps them as pictures instead. Handwriting, signatures, logos and stamps stay as original pixels, which cannot be retyped (cover them and add text in Edit PDF). Misread words with high confidence will be typed wrong. Flat rectangles keep their colour; gradients, patterned or rounded backgrounds and pictures behind text do not. Tables keep only their ruled lines and fills. A page of line art with labels (a plan or a diagram) is kept whole as a cleaned picture, with its words as invisible text; a switch retypes such pages anyway. Curved pages are not flattened, and photo edge detection runs only when every file is an image.
- **OCR reads printed text, not handwriting,** and accuracy varies by language and scan quality.
- **PDF to Audio reads aloud with your browser's voices.** Browsers don't let pages record speech, so it can't save an audio file.
- **AI answers can be wrong.** Small on-device models are weaker than hosted ones. Chat shows the page each answer comes from, so you can check.
- **Models are big.** Plan for a few hundred megabytes of storage and a decent connection for the first download of each.
- **Signature placement on rotated pages:** the position is correct, but the image isn't counter-rotated.

## Run locally

```sh
git clone <repository-url>
cd inkgraft
npm install
npm run dev        # http://localhost:5173
npm test           # node:test suites: text ops, page ops, stamping, security, OCR layer, AI helpers
npm run build      # typecheck, then a production build in dist/
npx vite preview   # serve dist/ with the production security headers
```

Use **npm** (not bun). `npm run dev` and `npm run build` first run `scripts/vendor.mjs`, which copies the runtime libraries (pdf.js worker, ONNX runtime wasm, Tesseract and its languages, fonts) from `node_modules` into `public/vendor`.

The source-repository link shown in the app comes from the build-time variable `VITE_REPO_URL`. Copy `.env.example` to `.env.local` and set it, or leave it empty to hide the link.

## Deploy

inkgraft is a static site. Serve `dist/` from any static host with the headers from `vercel.json`; the CSP matters, and the SPA rewrites send `/tools/:id`, `/recent` and `/starred` to `index.html`. `dist/` is about 180 MB, but almost all of that is lazy assets (OCR languages, fonts, wasm) that a visitor downloads only when a tool needs them. The main script is under 500 kB.

## Layout

| Path | Contents |
|---|---|
| `src/pages/` | Dashboard, tool page frame, recent and starred lists |
| `src/tools/` | One lazily loaded component per tool |
| `src/components/` | Sidebar, command palette, drop zone, UI primitives; `editor/` holds the editor shell |
| `src/lib/` | Pure logic: page operations, stamping, encryption, composing text into PDFs, the text-editing engine, language data, retrieval, translation, the local AI client |
| `src/lib/registry.ts` | Every tool and its category |
| `src/hooks/` | `useInlinePdfEditor` |
| `public/editor/` | The Scan Editor, a standalone page |
| `scripts/vendor.mjs` | Copies runtime libraries into `public/vendor` |
| `tests/` | node:test suites |

## Contributing

See `CONTRIBUTING.md`. `AGENTS.md` and `CLAUDE.md` describe the codebase and working rules for coding assistants.

## Responsible use

inkgraft is for fixing your own documents. Don't use it to forge or falsify documents; that is illegal in most places.

## Licence

MIT, see `LICENSE`. Third-party libraries, fonts and models, with their licences, are listed in `THIRD_PARTY_NOTICES.md`. Font licence texts are in `licenses/fonts/`.
