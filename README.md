# inkgraft

Private PDF tools that run entirely in your browser. For the full feature list, see [FEATURES.md](FEATURES.md). Nothing you open is uploaded: every file is read, changed and saved on your own device. Once the page has loaded, the tools work offline. The optional AI models are the one thing that needs a network, once, to download.

The name is **ink** plus **graft**. When you edit a scanned or printed PDF, the new letters are cut from the document's own ink and typeface and grafted in, so the change can't be told apart from the original.

## Privacy model

- Files are read, changed and saved in your browser. There is no upload endpoint.
- No third-party scripts. Libraries, workers, WebAssembly, fonts and OCR language files are self-hosted.
- A strict Content Security Policy blocks everything else. The only extra hosts are two Hugging Face addresses used to download optional AI models.
- The details are in [Privacy and security](#privacy-and-security).

## Demos

| Edit PDF: click a word and type | Clean Up Scan: rebuild a scan as typed text |
|---|---|
| ![Editing a line of text on an invoice in Edit PDF](docs/screenshots/demo-edit.gif) | ![Clean Up Scan rebuilding a scanned letter as clean typed text](docs/screenshots/demo-clean.gif) |

| Compress | Searchable PDF (OCR) | Phone layout |
|---|---|---|
| ![Compress shrinking a 2.6 MB scan to 110 KB](docs/screenshots/demo-compress.gif) | ![OCR adding a text layer to a scanned letter](docs/screenshots/demo-ocr.gif) | ![The phone layout with bottom tabs and the Edit PDF tool](docs/screenshots/demo-phone.gif) |

The demos use made-up documents. See `docs/screenshots/SOURCES.md`.

## Screenshots

| | |
|---|---|
| ![Dashboard, light theme](docs/screenshots/dashboard-light.png) **Dashboard** | ![Dashboard, dark theme](docs/screenshots/dashboard-dark.png) **Dark theme** |
| ![Edit PDF with a line of text just edited, and the font panel](docs/screenshots/edit-pdf-inline-edit.png) **Edit PDF**: change the real text, with font choices | ![Clean Up Scan with the scan on the left and the rebuilt page on the right](docs/screenshots/clean-up-scan-before-after.png) **Clean Up Scan**: before and after |
| ![Make Scanned Copy with presets and sliders](docs/screenshots/make-scanned-copy.png) **Make Scanned Copy** | ![PDF Filters with Magic colour applied to a scan](docs/screenshots/pdf-filters.png) **PDF Filters** |
| ![Compress PDF showing 2.65 MB reduced to 110 KB](docs/screenshots/compress-result.png) **Compress PDF** | ![Organize Pages with page thumbnails](docs/screenshots/organize-pages.png) **Organize Pages** |
| ![Redact PDF with a box drawn over an address](docs/screenshots/redact-pdf.png) **Redact PDF** | ![Protect PDF with password and permission options](docs/screenshots/protect-pdf.png) **Protect PDF** |
| ![Searchable PDF after OCR, with the first words found](docs/screenshots/ocr-searchable-pdf.png) **Searchable PDF (OCR)** | ![AI summarizer using the extractive engine](docs/screenshots/ai-summarizer-extractive.png) **AI summarizer** (the extractive engine needs no download) |
| ![Markdown to PDF with a live page preview](docs/screenshots/markdown-to-pdf.png) **Markdown to PDF** | ![PDF to JPG or PNG options](docs/screenshots/pdf-to-images.png) **PDF to JPG / PNG** |
| ![GST invoice form with a live preview](docs/screenshots/gst-invoice.png) **GST Invoice** | ![Collab whiteboard with a pen stroke and a rectangle](docs/screenshots/collab-whiteboard.png) **Collab Whiteboard** |
| ![Command palette searching for compress](docs/screenshots/command-palette.png) **Command palette** (Cmd+K or Ctrl+K) | ![Edit PDF in the dark theme](docs/screenshots/edit-pdf-dark.png) **Edit PDF, dark** |

### Clean Up Scan step by step

| | |
|---|---|
| ![Numbered approval boxes on the page preview. Nothing unsure is typed or removed until you approve it.](docs/screenshots/clean-up-scan-approvals.png) Numbered approval boxes on the page preview. Nothing unsure is typed or removed until you approve it. | ![Show changes marks what needs approval, what you approved and what is typed text. The boxes are only in this preview; the PDF carries none.](docs/screenshots/clean-up-scan-show-changes.png) Show changes marks what needs approval, what you approved and what is typed text. The boxes are only in this preview; the PDF carries none. |
| ![Each dust, speck or mark item lets you keep it as a picture, remove it as dust, or type it as text.](docs/screenshots/clean-up-scan-dust-choice.png) Each dust, speck or mark item lets you keep it as a picture, remove it as dust, or type it as text. | ![After Confirm all suggestions, every item is approved and the preview shows the result before you download.](docs/screenshots/clean-up-scan-confirmed.png) After Confirm all suggestions, every item is approved and the preview shows the result before you download. |
| ![Before and after slider, left and right. Drag the line to compare the scan with the rebuilt page.](docs/screenshots/clean-up-scan-slider-left-right.png) Before and after slider, left and right. Drag the line to compare the scan with the rebuilt page. | ![The same slider, top and bottom.](docs/screenshots/clean-up-scan-slider-top-bottom.png) The same slider, top and bottom. |
| ![A drawing page is kept as a cleaned picture, with its words searchable. Retype drawings too types it anyway.](docs/screenshots/clean-up-scan-drawing-page.png) A drawing page is kept as a cleaned picture, with its words searchable. Retype drawings too types it anyway. | ![Download as PDF, Word, Text, CSV, PNG, JPG or ZIP.](docs/screenshots/clean-up-scan-download-as.png) Download as PDF, Word, Text, CSV, PNG, JPG or ZIP. |

Confirm all suggestions applies every suggestion except that it never types unsure words and keeps symbols, logos, stamps, signatures and drawing pages as pictures. Marks about 3 mm or smaller and strips along the sheet edge count as dust, so switch one to Keep as picture first to keep it. History is off until you choose Keep history; kept files stay on this device for 7 days.

Phone layout:

| | | |
|---|---|---|
| ![Dashboard on a phone with bottom tabs](docs/screenshots/phone-dashboard.png) | ![Tool menu on a phone](docs/screenshots/phone-menu.png) | ![Edit PDF on a phone](docs/screenshots/phone-edit-pdf.png) |

## All tools

Every tool runs on your device. This list is generated from `src/lib/registry.ts` by `node scripts/gen-tool-list.mjs`, so it and its counts cannot drift; do not edit it by hand. Options, limits and the engine behind each tool are in [FEATURES.md](FEATURES.md).

<!-- tools:start (generated by scripts/gen-tool-list.mjs; do not edit) -->

81 tools in 10 categories.

### Scan & Workflow (7)

- **Scan Editor**: Edit text in scanned PDFs using letters cloned from the scan itself — same typeface, same ink, same tilt.
- **Scan Document**: Use your camera to scan a document, straighten it and save it as a PDF.
- **Make Scanned Copy**: Turn a PDF, Word file or images into a realistic scanner copy — tilt, paper tone, grain — with text kept crisp.
- **Clean Up Scan**: Rebuild a scan or photo as typed text on a clean white page. Unsure words, dust, scanner-edge junk lines, dashed lines and marks show on a preview of the page with numbered approval boxes; nothing unsure is typed, removed or redrawn until you approve it: everything else stays a picture of the original. More than 3 small marks — including marks off the sheet or along its edge — are offered as one group, and more than one dashed line as one item. Confirm all suggestions applies every suggestion, but never types unsure words and keeps symbols, logos, stamps, signatures and drawing pages as pictures. Marks about 3 mm or smaller count as dust; switch an edge item or small mark to Keep as picture first to keep it.
- **Remove Shadows & Fingers**: Flatten shadows and uneven light and paint out fingers at the page edge on photos and scans of documents — images or PDFs, saved as PDF or images.
- **Workflow Builder**: Chain several tools — compress, watermark, number — and run them in one go.
- **PDF Filters**: Scan-app filters for any PDF or image — Magic colour, B&W, Whiteboard and more — per page or for all.

### Page Management (17)

- **Merge PDFs**: Combine several PDFs into one, in the order you choose.
- **Split PDF**: Cut a PDF into separate files by page ranges or every N pages.
- **Split PDF by Text**: Start a new file at every page that contains a phrase.
- **Split PDF by Bookmarks**: Save each bookmarked section as its own PDF, named after the bookmark.
- **Split PDF by Size**: Cut a PDF into parts that each stay under a size limit in MB.
- **Compress PDF**: Shrink a PDF by re-encoding its pages at the quality you pick.
- **Organize Pages**: Drag to reorder, rotate or remove pages, with live thumbnails.
- **Rotate PDF**: Rotate every page, or just the ones you pick, by 90°, 180° or 270°.
- **Delete Pages**: Remove pages by clicking them or typing a range.
- **Extract Pages**: Pick pages and save them as a new PDF.
- **Alternate & Mix**: Interleave the pages of two PDFs, one page from each in turn.
- **Why Is My PDF Big?**: See which images, fonts and pages take up the space.
- **Split Pages in Half**: Slice every page down the middle — for two-page book scans.
- **Flip PDF**: Mirror pages horizontally, vertically or both.
- **Pages Per Sheet**: Put 2, 4, 6, 9 or 16 pages on one sheet to save paper.
- **Crop & Resize**: Trim margins or fit pages to A4 or Letter.
- **PDFs to ZIP**: Bundle many PDFs into one ZIP archive.

### Edit & Annotate (14)

- **Sign PDF**: Draw or type your signature and place it anywhere on the page.
- **Add Watermark**: Stamp text or an image (logo, seal) on your pages — tiled or placed, angle and opacity your way.
- **Add Page Numbers**: Number pages with your choice of position, format and start.
- **Edit PDF & Add Signature**: Edit existing PDF text in-place or in reflowable Document Mode, plus add text, images, and signatures.
- **Fill PDF Form**: Fill a fillable PDF and lock the answers in.
- **Redact PDF**: Permanently remove sensitive text and areas.
- **Bates Numbering**: Stamp sequential Bates numbers across documents.
- **Headers & Footers**: Add headers and footers with text, dates and page numbers.
- **Flatten PDF**: Make forms and annotations permanent.
- **Invert Colours**: Dark, sepia or high-contrast versions of a PDF.
- **Text to Handwriting**: Turn typed text into realistic handwritten notes.
- **PDF to Handwriting**: Turn a PDF or typed text into realistic handwritten notes.
- **Handwriting to PDF**: Convert handwritten pages to typed text, keeping the original layout.
- **Thumbmark Maker**: Photograph or upload a thumbprint and get a clean transparent PNG for forms.

### Convert → PDF (12)

- **Images to PDF**: Turn JPG, PNG and WebP images into one PDF.
- **Word to PDF**: Convert .doc and .docx files to PDF with clean formatting.
- **Excel to PDF**: Convert spreadsheets (.xlsx, .xls) to formatted PDF tables.
- **PowerPoint to PDF**: Convert .pptx presentations to PDF — no upload, 100% private.
- **Text to PDF**: Convert plain-text files into clean PDFs.
- **Markdown to PDF**: Convert Markdown into a nicely typeset PDF.
- **HTML to PDF**: Convert HTML files into PDFs.
- **CSV ↔ PDF Converter**: Convert CSV to formatted PDFs or extract tables from PDFs back to CSV.
- **Create PDF**: Write rich text with headings, lists, and images — export as PDF.
- **Resume Builder**: Build a resume from a template, then export a PDF or LaTeX source.
- **eBook to PDF**: Convert EPUB, TXT & HTML eBooks to beautifully typeset PDFs.
- **Audio to PDF**: Transcribe a recording on your device with Whisper, edit the text, and save it as a PDF with optional timestamps.

### Convert → Other (13)

- **PDF to JPG / PNG**: Export every page as a high-quality image, zipped.
- **PDF to TIFF**: Convert every page of a PDF into one multi-page TIFF at 150–300 DPI.
- **PDF to Word**: Convert PDF to editable .docx that keeps the page layout. No upload.
- **PDF to Excel**: Extract tables and positioned data from PDFs into XLSX spreadsheets.
- **PDF to PowerPoint**: Convert PDF to editable .pptx presentations — 100% local.
- **PDF to Markdown**: Convert PDF headings, lists, and paragraphs into clean Markdown.
- **PDF to HTML**: Convert PDF to pixel-accurate or semantic HTML.
- **PDF to EPUB**: Convert PDFs into portable EPUB eBook files for any e-reader.
- **PDF to PDF/A**: Archive-grade PDF/A-1b or PDF/A-2b with embedded XMP & sRGB OutputIntent.
- **Extract Text**: Copy out all the text of a PDF.
- **Extract Images**: Pull out the embedded images at original quality.
- **Edit Metadata**: Read and rewrite title, author, subject and keywords.
- **PDF to Audio**: Listen to a PDF read aloud by your browser.

### Security & Privacy (7)

- **Protect PDF**: Lock a PDF with a password using strong encryption.
- **Remove Password**: Remove the password from a PDF you can open.
- **Unlock PDF**: Remove printing, copying and editing restrictions from a PDF that opens without a password.
- **File Fingerprint**: SHA-256, SHA-512, SHA-1 and MD5 hashes to check a file is unchanged.
- **Auto-Redact PII**: Find and remove Aadhaar, PAN, card numbers, emails and phones.
- **Redaction Checker**: Check whether blacked-out text in a PDF is really gone or still recoverable.
- **Privacy Risk Scanner**: Detect Aadhaar, PAN, card numbers & hidden metadata, and export a scrubbed PDF.

### AI Tools (3)

- **AI PDF Summarizer**: Summarize a PDF on your device — with your browser’s built-in AI when it has one, otherwise a private extractive summary.
- **Chat with PDF**: Ask questions about a PDF and get answers with page citations — retrieved and answered on this device.
- **Translate PDF**: Translate a PDF into another language on your device. Each sentence is detected on its own, so mixed-language documents work.

### OCR & Smart (3)

- **Searchable PDF (OCR)**: Add a hidden text layer to scanned PDFs so you can search and copy.
- **Compare PDFs**: Compare two PDFs side-by-side with both visual pixel diff and line-by-line text diff.
- **Repair PDF**: Rebuild damaged or broken PDF files.

### Business (3)

- **GST Invoice**: Create GST tax invoices with CGST, SGST, IGST and HSN codes.
- **POS Bill**: Quick shop bills with products, GST and thermal-printer layout.
- **GST Filing Prep**: Compress and split PDFs to fit GST portal upload limits.

### Collaborate & Share (2)

- **P2P File Share**: Send any file directly to another browser over WebRTC. It goes straight between browsers and nothing is uploaded.
- **Collab Whiteboard**: Real-time P2P WebRTC drawing and annotation canvas. Strokes go straight between browsers and nothing is uploaded.

<!-- tools:end -->

### Highlights

- **Edit PDF in the original font.** Click a word and type. The editor reuses the font embedded in the file. When that isn't possible it says so and asks before substituting a look-alike or a metric-compatible open font.
- **Move the pictures already in a PDF.** Drag, resize, rotate or delete them. The paint operator in the page is rewritten, so no copy stays at the old place. The editor also works on phones: one finger scrolls, two fingers zoom, a tap selects.
- **Scan Editor.** On scanned pages, new letters are cut from the scan itself and matched to the ink of the word they replace.
- **Redaction that really removes data.** Pages are rebuilt with the boxes burned in, so nothing remains under them. The redaction checker looks for text still hiding under black boxes in any PDF.
- **Live previews.** Watermarks, page numbers, headers, flips, crops, conversions and invoices show the real output while you change options.
- **Works like an app.** It has a web app manifest for installing to a home screen, a phone layout (bottom tabs, sheets) and a desktop editor shell.

## AI and models (on device)

This app sends nothing to an AI service. The AI tools run models in your browser. Some use the browser's own built-in AI where it exists (Chrome's Summarizer and Prompt APIs). That model is provided and run by the browser, not by this app, so what it does with text is up to the browser; this page cannot promise that text never leaves the device for that engine. Check your browser's own AI privacy settings. Tools that use it say so. The rest download an open model **once** from Hugging Face (`huggingface.co`, and its CDN `us.aws.cdn.hf.co`), cache it in the browser and run it locally. Those two hosts are the only network addition to the page's allow-list. They serve model files only, never your documents.

| Model | Used for | Download size | Licence |
|---|---|---|---|
| multilingual-e5-small | Meaning-based search in Chat, across languages | about 118 MB | MIT |
| Qwen3 0.6B (Standard) | Chat and summaries | about 570 MB (919 MB on GPUs without half-precision shaders) | Apache-2.0 |
| M2M-100 418M | Translate PDF, answers in another language, transcript translation | about 632 MB | MIT |
| Whisper base (multilingual) | Audio to PDF | about 80 MB (wasm), about 209 MB (WebGPU) | MIT |
| Florence-2 base (fine-tuned) | Clean Up Scan: optional second reading of unsure words (off by default) | about 275 MB | MIT |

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
- **History (opt-in, on this device).** After your first run, inkgraft asks whether to keep a history. If you choose Keep, the files you open and the results you download are stored in this browser's IndexedDB for 7 days, then deleted, so you can use them again without uploading. Nothing is sent anywhere. Protect, unlock, redact and other password tools, and password-protected PDFs, are never kept; files over 100 MB are listed by name only, and the total is capped at 300 MB (oldest removed first). Turn it off or clear it in Settings; deleting an entry deletes its bytes. Your browser may clear this storage on its own.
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
- **Clean Up Scan is a reconstruction, not the original file.** Check it against the scan. Latin text is retyped in Arimo (Arial metrics) or Tinos (Times metrics), chosen per page; other scripts use Noto Sans; italics and other typefaces are not matched. OCR text is never corrected automatically: words the reader is unsure of (and most shaky digits) are listed for you to check against the original; each shows as a numbered box on the page preview and stays a picture of the original until you approve it, and only then is its reading typed. Download warns when items are unapproved. A switch keeps all unsure words as pictures regardless. Another switch, on by default, asks an on-device model for a second reading of unsure words (the model, about 275 MB, is downloaded once from Hugging Face the first time a page has unsure words; turn the switch off to skip it): a word without digits or amounts on which both readers agree exactly is approved and typed; everything else stays listed. It runs on WebAssembly and is slow (around 20 seconds a word on one test machine). When a PDF page is a scan placed on a page of its own colour, it is cropped to the scan only if the rest of the page is blank. A dashed line that runs into the sheet's own edge is edge junk, not print; other dashed lines, scanner-edge junk lines and marks off the sheet are listed too, and a page with more than 300 items is kept whole as a picture. Handwriting, signatures, logos and stamps stay as original pixels, which cannot be retyped (cover them and add text in Edit PDF). Misread words with high confidence will be typed wrong. Flat rectangles keep their colour; gradients, patterned or rounded backgrounds and pictures behind text do not. Tables keep only their ruled lines and fills. A page of line art with labels (a plan or a diagram) is kept whole as a cleaned picture, with its words as invisible text; a switch retypes such pages anyway. A page photographed on its side or upside down is turned upright when the orientation reader is sure (it needs a fair amount of printed text). An amount whose decimal point the reader may have lost, judged against the other amounts in its column, is listed for approval rather than typed. Curved pages are not flattened, and photo edge detection runs only when every file is an image.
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
