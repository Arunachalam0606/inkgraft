# inkgraft features

A detailed companion to `README.md`. It describes what exists on this branch. The tool list comes from `src/lib/registry.ts`; run `node scripts/gen-tool-list.mjs` to regenerate the list and counts in the README. No count is written by hand in this file.

How to read the tool sections: each tool has what it does, its notable options, what goes in and out, and the engine in `src/lib` (or the tool file in `src/tools`) that does the work. Everything runs in the browser. Output is saved with a normal browser download; nothing is uploaded.

Shared behaviour for every tool: files are opened with a drop zone or a file picker (or dropped anywhere on a tool page), password-protected PDFs are refused with a message that points to Remove Password, and progress is shown with the scan lamp with real page counts.

## Contents

1. [Tools by category](#tools-by-category)
2. [Editing engine](#editing-engine)
3. [On-device AI](#on-device-ai)
4. [OCR languages](#ocr-languages)
5. [The app itself](#the-app-itself): editor shell, command palette, phone layout, themes, shortcuts
6. [Privacy and security model](#privacy-and-security-model)
7. [Supported file types](#supported-file-types)
8. [Known limits](#known-limits)

---

## Tools by category

### Scan & Workflow

- **Scan Editor** (`public/editor/`, standalone page at `/editor/`). Opens a scanned PDF or photo, recognises the text on the device (Tesseract), and lets you edit words with letters cloned from the scan itself, so the new text keeps the typeface, ink and tilt. Tools: edit words (V), add text (T), cover with paper colour (R), highlight (H), image, signature, find and replace, typeface choice, undo and redo, zoom, full screen, page rail. Export uses jsPDF. Input: PDF or image. Output: PDF.
- **Scan Document** (`src/tools/Scanner.tsx`, `lib/edges.ts`, `lib/warp.ts`, `lib/filters.ts`). Uses the device camera to capture pages, finds the page edges, straightens the perspective and applies a scan filter. Pages are saved as one PDF.
- **Make Scanned Copy** (`src/tools/ScanCopy.tsx`, `lib/scanLook.ts`, `lib/scanFold.ts`, `lib/scanStains.ts`). Makes a PDF, Word file or set of images look like a scanner copy. Presets: Office, Photocopier, Phone app, Old book, Custom. Controls: tilt, paper tone, grain, optical blur, sharpening, uneven light, dust and toner specks, lid shadow, ink density, book scan, stains (coffee rings, water marks, age spots, ink smudges, toner streaks and scratches, dirty edges, with strength and share of pages), folds and crumple, colour or grayscale or B&W, 150, 200 or 300 DPI, JPEG quality, and which pages. Output: image-based PDF.
- **Clean Up Scan** (`src/tools/CleanScan.tsx`, `lib/rebuild.ts`, `lib/rebuildFaces.ts`, `lib/rebuildPdf.ts`, `lib/ocrLangs.ts`). Reads a scanned PDF or photos with OCR and rebuilds each page as typed text on a clean white page. You pick the languages on the page (OCR files are self-hosted and their download size is shown). Words the reader is unsure of are listed for review against the original. Latin text is typed in Arimo or Tinos, other scripts in Noto Sans; handwriting, signatures, logos and stamps stay as pixels. Details and limits are in the README. Output: PDF.

#### Clean Up Scan step by step

| | |
|---|---|
| ![Numbered approval boxes on the page preview. Nothing unsure is typed or removed until you approve it.](docs/screenshots/clean-up-scan-approvals.png) Numbered approval boxes on the page preview. Nothing unsure is typed or removed until you approve it. | ![Show changes marks what needs approval, what you approved and what is typed text. The boxes are only in this preview; the PDF carries none.](docs/screenshots/clean-up-scan-show-changes.png) Show changes marks what needs approval, what you approved and what is typed text. The boxes are only in this preview; the PDF carries none. |
| ![Each dust, speck or mark item lets you keep it as a picture, remove it as dust, or type it as text.](docs/screenshots/clean-up-scan-dust-choice.png) Each dust, speck or mark item lets you keep it as a picture, remove it as dust, or type it as text. | ![After Confirm all suggestions, every item is approved and the preview shows the result before you download.](docs/screenshots/clean-up-scan-confirmed.png) After Confirm all suggestions, every item is approved and the preview shows the result before you download. |
| ![Before and after slider, left and right. Drag the line to compare the scan with the rebuilt page.](docs/screenshots/clean-up-scan-slider-left-right.png) Before and after slider, left and right. Drag the line to compare the scan with the rebuilt page. | ![The same slider, top and bottom.](docs/screenshots/clean-up-scan-slider-top-bottom.png) The same slider, top and bottom. |
| ![A drawing page is kept as a cleaned picture, with its words searchable. Retype drawings too types it anyway.](docs/screenshots/clean-up-scan-drawing-page.png) A drawing page is kept as a cleaned picture, with its words searchable. Retype drawings too types it anyway. | ![Download as PDF, Word, Text, CSV, PNG, JPG or ZIP.](docs/screenshots/clean-up-scan-download-as.png) Download as PDF, Word, Text, CSV, PNG, JPG or ZIP. |

Confirm all suggestions applies every suggestion except that it never types unsure words and keeps symbols, logos, stamps, signatures and drawing pages as pictures. Marks about 3 mm or smaller and strips along the sheet edge count as dust, so switch one to Keep as picture first to keep it. History is off until you choose Keep history; kept files stay on this device for 7 days.

- **Workflow Builder** (`src/tools/Batch5.tsx`, `lib/ops3.ts`). Chains steps and runs them in order on one file. The steps are rotate all pages, watermark, page numbers, header or footer, Bates numbers, flatten, wipe metadata, compact (lossless) and password-protect, which must come last.

### Page Management

- **Merge PDFs** (`src/tools/Merge.tsx`, `lib/pdf.ts`). Combine several PDFs into one in the order you set. Output: `merged.pdf`.
- **Split PDF** (`src/tools/Split.tsx`, `lib/ops.ts`, `lib/ranges.ts`). Modes: each page, every N pages, custom ranges such as `1-3, 4-6, 7-`; optionally one file per range. Output: files, zipped when there are several.
- **Split PDF by Text** (`src/tools/SplitMore.tsx`, `lib/ops4.ts`). Starts a new file at each page containing a phrase. Options: ignore or match case. Page text comes from pdf.js, so scanned pages need OCR first.
- **Split PDF by Bookmarks** (`SplitMore.tsx`, `lib/ops4.ts`). Reads the outline and saves each bookmarked section as its own PDF named after the bookmark.
- **Split PDF by Size** (`SplitMore.tsx`, `lib/ops2.ts`). Cuts into parts under a limit in MB.
- **Compress PDF** (`src/tools/Compress.tsx`). Three levels. Lossless rewrites the file structure and keeps text selectable. Strong re-renders each page as a 150 DPI JPEG (quality 0.68). Extreme uses 96 DPI (quality 0.5). The two lossy levels turn text into picture. If the result is not smaller, the original is returned and the tool says so. Shows before and after size.
- **Organize Pages** (`src/tools/Organize.tsx`, `lib/ops.ts`). Drag to reorder, rotate or remove pages with live thumbnails.
- **Rotate PDF** (`src/tools/Rotate.tsx`, `lib/ops.ts`). All pages or a picked set, by 90, 180 or 270 degrees.
- **Delete Pages** and **Extract Pages** (`src/tools/PickPages.tsx`, `lib/ops.ts`). Click pages or type a range. Deleting every page is refused.
- **Alternate & Mix** (`src/tools/Batch2.tsx`, `lib/ops2.ts` `interleave`). Interleaves the pages of two PDFs.
- **Why Is My PDF Big?** (`Batch2.tsx`, `lib/ops2.ts` `sizeReport`). Lists which images, fonts and pages use the space.
- **Split Pages in Half** (`Batch2.tsx`, `splitHalves`). Cuts every page left and right or top and bottom, for two-page scans.
- **Flip PDF** (`Batch2.tsx`, `flip`). Mirror horizontally, vertically or both.
- **Pages Per Sheet** (`Batch2.tsx`, `nUp`). 2, 4, 6, 9 or 16 pages on a sheet.
- **Crop & Resize** (`Batch2.tsx`, `cropMargins`, `fitTo`). Trim margins, or fit pages to A4 or Letter.
- **PDFs to ZIP** (`Batch2.tsx`, JSZip). Bundles PDFs into a ZIP.

### Edit & Annotate

- **Sign PDF** (`src/tools/Sign.tsx`, `lib/ops.ts` `stampImage`, `lib/transform.ts`). Draw or type a signature (black or blue ink), place it on a page, move it with the arrow keys. See limits for rotated pages.
- **Add Watermark** (`Watermark.tsx`, `lib/ops.ts` `watermark`, `imageWatermark`). Text or image (PNG or JPG). Options: tiled or placed (centre and the four corners), colour, size, opacity, scale for images. Characters the chosen font cannot draw are refused with a message.
- **Add Page Numbers** (`PageNumbers.tsx`, `lib/ops.ts` `pageNumbers`). Formats `1`, `Page 1`, `1 / N`, `Page 1 of N`; position, size, start number.
- **Edit PDF & Add Signature** (`src/tools/EditPdf.tsx`, `EditPdfInPlace.tsx`, `src/hooks/useInlinePdfEditor.ts`). See [Editing engine](#editing-engine).
- **Fill PDF Form** (`Batch5.tsx`, `lib/ops3.ts` `readFields`, `fillFields`). Fills fillable (AcroForm) PDFs; can lock the answers in. Password option for protected forms.
- **Redact PDF** (`Batch4.tsx`, `lib/ops.ts`, `lib/raster.ts`). Drag on the page to draw boxes, move or resize them, click one to switch it off. Pages are rebuilt as images with the boxes burned in, so the hidden text is gone, not covered.
- **Bates Numbering** (`Batch2.tsx`, `lib/ops2.ts` `bates`). Prefix, start number and digit count, stamped across the file.
- **Headers & Footers** (`Batch2.tsx`, `headerFooter`, `fillTemplate`). Text with dates and page numbers.
- **Flatten PDF** (`Batch2.tsx`, `flatten`). Makes form fields and annotations permanent.
- **PDF Filters** (`src/tools/PdfFilters.tsx`, `components/Filters.tsx`, `lib/filters.ts`). Scan-app filters per page or for all: Original, Auto enhance, Magic colour, Lighten, Grayscale, B&W, Eco / fax, Whiteboard, Photo, Sepia. Input PDF, JPG, PNG or WebP. Resolution 150, 200 or 300 DPI. Live before and after. Output pages are images (B&W and Eco are stored compactly).
- **Invert Colours** (`Batch4.tsx`). Dark mode, sepia, high contrast or greyscale versions.
- **Text to Handwriting** (`src/tools/Handwriting.tsx`) and **PDF to Handwriting** (`HandwritingTools.tsx`). Typed text or a PDF becomes handwritten pages (Caveat font). Options: paper (ruled, grid, plain), ink (blue or black), size, messiness or natural variation, with a page preview.
- **Handwriting to PDF** (`HandwritingTools.tsx`, `lib/raster.ts`). OCRs handwritten page images or a scanned PDF (Tesseract, English) and exports typed text. OCR reads printed text far better than handwriting; check the result.
- **Thumbmark Maker** (`src/tools/Thumbmark.tsx`). A photographed or uploaded thumbprint on white paper becomes a transparent PNG. Options: ink colour (black, blue, red), threshold, contrast, edge feather. Camera or file.

### Convert → PDF

- **Images to PDF** (`ImagesToPdf.tsx`, `lib/pdf.ts`). JPG, PNG, WebP, GIF or BMP. Page size A4, Letter or fit image; margin.
- **Word to PDF**, **Excel to PDF**, **PowerPoint to PDF** (`OfficeConvert.tsx`, `lib/officeToPdf.ts`; mammoth, SheetJS, JSZip). Typeset on the device with `lib/compose.ts`. Layout is a rendering of the content, not a pixel copy of the Office view. Excel offers one sheet per page or combine into one sheet; PowerPoint takes 16:9 or 4:3 and slide numbers.
- **Text**, **Markdown**, **HTML**, **CSV ↔ PDF** (`Convert.tsx`, `lib/compose.ts`). Orientation auto, portrait or landscape. CSV also works backwards: tables from a PDF to CSV.
- **Create PDF** (`Creators.tsx`, `lib/compose.ts`). A block editor (headings, lists, images) with move, remove and orientation, exported as PDF.
- **Resume builder** (`Creators.tsx`). Templates Modern, Classic and Minimal; export PDF or LaTeX source.
- **eBook to PDF** (`FormatConvert.tsx`, `lib/epub.ts`). EPUB, TXT or HTML into a typeset PDF.
- **Audio to PDF** (`AudioToPdf.tsx`, `lib/audio.ts`, `lib/localAi.ts`). Transcribes a recording on the device with Whisper, lets you edit the text, saves a PDF with or without timestamps; language detected or chosen; can translate to English or, via M2M-100, another language. Model download, see [On-device AI](#on-device-ai).

### Convert → Other

- **PDF to JPG / PNG** (`PdfToImages.tsx`). Page range, format and resolution; zipped.
- **PDF to TIFF** (`FormatConvert.tsx`, `lib/tiff.ts`). One multi-page TIFF at 150, 200 or 300 DPI.
- **PDF to Word** (`OfficeConvert.tsx`, `lib/pdfToOffice.ts`, `lib/pdfToWordLayout.ts`). Modes: same layout, text pages, text flow. Output `.docx`.
- **PDF to Excel**, **PDF to PowerPoint** (`OfficeConvert.tsx`, `lib/pdfToOffice.ts`). Rows and columns clustered by position to `.xlsx` (sheet option per page or combined); slides to `.pptx`.
- **PDF to Markdown** (`OfficeConvert.tsx`). Reconstructs headings, paragraphs and lists.
- **PDF to HTML** (`FormatConvert.tsx`). Positioned or semantic layout.
- **PDF to EPUB** (`FormatConvert.tsx`, `lib/epub.ts`). Chapters automatic or per page.
- **PDF to PDF/A** (`OfficeConvert.tsx`, `lib/pdfa.ts`). PDF/A-1b or PDF/A-2b with XMP metadata and an sRGB output intent.
- **Extract Text**, **Extract Images** (`Extract.tsx`). Text copied out; embedded images at original quality.
- **Edit Metadata** (`Batch2.tsx`, `readMeta`, `writeMeta`). Title, author, subject, keywords.
- **PDF to Audio** (`Extract.tsx`). Reads the PDF aloud with the browser's own voices. It cannot save an audio file.

### Security & Privacy

- **Protect PDF** (`Security.tsx`, `lib/ops.ts` `protect`). Password with AES-256 (type it twice, show or hide it), with permissions you can allow: print, copy text and images, edit pages and annotations.
- **Remove Password** and **Unlock PDF** (`Security.tsx`, `unlock`, `unlockRestrictions`). Remove the open password (you need it) or the printing, copying and editing restrictions of a PDF that opens without a password.
- **File Fingerprint** (`Extract.tsx`, `lib/md5.ts`). SHA-256, SHA-384, SHA-512 and SHA-1 through Web Crypto, MD5 built in.
- **Auto-Redact PII** (`Batch4.tsx`, `lib/pii.ts`). Finds Aadhaar, PAN, card numbers, emails and phones, proposes boxes you can switch off, and burns them in the same way as Redact.
- **Redaction Checker** (`SecurityExtra.tsx`, `lib/redactionCheck.ts`). Checks for text still hidden under black boxes.
- **Privacy Risk Scanner** (`SecurityExtra.tsx`, `lib/pii.ts`, `lib/scrubMeta.ts`). Scans text, OCRs scanned pages for personal data, audits hidden metadata, exports a cleaned PDF.

### AI Tools

See [On-device AI](#on-device-ai).

- **AI PDF Summarizer** (`AiSummarize.tsx`, `lib/aiSummarize.ts`, `lib/aiBrowser.ts`, `lib/llm.ts`). Options: length (short, medium, long), format (paragraph or key points), summary language. Uses Chrome's built-in Summarizer when present, the local chat model on WebGPU, or an extractive summary that downloads nothing.
- **Chat with PDF** (`AiChat.tsx`, `lib/aiRetrieve.ts`, `lib/llm.ts`, `lib/localAi.ts`). Hybrid retrieval (BM25 plus multilingual embeddings), answers with page citations, reply language selectable.
- **Translate PDF** (`TranslatePdf.tsx`, `lib/translate.ts`, `lib/compose.ts`, `lib/composeFonts.ts`). M2M-100, sentence by sentence, so mixed-language documents work. Output: a re-flowed PDF, text and Word, not the original layout.

### OCR & Smart

- **Searchable PDF (OCR)** (`Ocr.tsx`, `lib/ops.ts` `addTextLayer`, `lib/raster.ts`). Renders each page at 180 DPI, runs Tesseract (English in this tool), keeps words above 35 percent confidence and adds an invisible text layer. Pages that already have text are skipped.
- **Compare PDFs** (`Batch4.tsx`, `lib/textDiff.ts`, `components/CompareViews.tsx`). Visual pixel diff and text diff (all lines or changes only).
- **Repair PDF** (`Batch4.tsx`). Rebuilds a damaged file, trying the whole structure first and then page by page, and logs what it did.

### Business

- **GST Invoice** (`Business.tsx`, `lib/gst.ts`, `lib/invoicePdf.ts`). CGST, SGST, IGST and HSN or SAC codes, supply intra or inter state, bank details, live preview.
- **POS Bill** (`Business.tsx`). Shop details, items, GST included or added, payment method, 80 mm receipt layout.
- **GST Filing Prep** (`Batch2.tsx`). Compresses and splits PDFs to fit portal size limits.

### Collaborate & Share

- **P2P File Share** and **Collab Whiteboard** (`Collab.tsx`, `lib/ice.ts`, `lib/p2pGuard.ts`). WebRTC directly between browsers. Pairing is by copying offer and answer codes (and host or join for the whiteboard). The whiteboard has pen, highlighter, line, rectangle, eraser and export. Connecting across networks is opt-in and uses a public STUN server only to learn your address.

---

## Editing engine

Edit PDF (`src/tools/EditPdf.tsx`) has two modes, "Edit on the page" and "Convert to Word/PDF" (a reflowable document mode with block types paragraph, headings and list item, bold, italic, move, delete and insert image).

**Edit on the page** (`EditPdfInPlace.tsx`, `useInlinePdfEditor.ts`):

- Tools: select, text, highlight, cover, image, signature, undo, redo. Cover hides what is under it; it does not remove it (use Redact for removal).
- Click a word and type. Existing text is rewritten in the page content stream (`lib/pdfContent.ts`, `lib/pdfTextEdit.ts`, `lib/pdfEdit.ts`) rather than drawn over.
- Text styling: font, size, colour, bold, italic, underline, align, letter spacing, line height, opacity.
- Pictures already in the PDF can be moved, resized, rotated, reset or deleted (`lib/pdfImageEdit.ts`); added images can make room by moving text down (`lib/makeRoom.ts`).
- Scanned text (`Scanned text` panel) hands off to the glyph-cloning flow.

**Font tiers** (`lib/fontFallback.ts`, `lib/pdfFonts.ts`, `lib/openFonts.ts`, `lib/woff.ts`):

1. **native**: every glyph is in the font embedded in the file.
2. **lookalike**: a new font keeps every original outline and takes missing glyphs from the closest open donor font, reshaped to the original's measured metrics.
3. **metric**: the font is not embedded (Arial, Times and the other standard fonts); a metric-compatible open font is used.
4. **open**: an open font you picked, or the best match when the original cannot be outlined (for example Type 3).

The editor says when it cannot use the original font and asks before substituting. Open fonts are self-hosted and listed in `THIRD_PARTY_NOTICES.md`.

**Glyph cloning** (`lib/glyphEngine.ts`, `public/editor/textops.js`): measures and morphs glyph outlines to build missing letters, and in the Scan Editor cuts new letters from the scan's own ink.

---

## On-device AI

No document is sent to an AI service. Models are downloaded once from `huggingface.co` and its CDN `us.aws.cdn.hf.co`, stored in the browser's Cache Storage and run locally through `@huggingface/transformers`, which is imported only in `src/lib/localAi.worker.ts`. Each tool's model panel shows the size and offers deletion. Sizes below are the constants in `src/lib/llm.ts` and `src/lib/localAi.ts`.

| Model | Used for | Download | Licence |
|---|---|---|---|
| multilingual-e5-small (`Xenova/multilingual-e5-small`) | Meaning-based search in Chat | 118 MB | MIT |
| Qwen3 0.6B (`onnx-community/Qwen3-0.6B-ONNX`) | Chat and summaries | 581 MB (q4f16); 930 MB (q4) on GPUs without `shader-f16` | Apache-2.0 |
| M2M-100 418M (`Xenova/m2m100_418M`) | Translate PDF, replies in another language, transcript translation | 632 MB | MIT |
| Whisper base, multilingual (`onnx-community/whisper-base`) | Audio to PDF | 80 MB on wasm, 209 MB on WebGPU (`AudioToPdf.tsx`) | MIT |

- The chat model needs WebGPU. Without it, Chat and Summarizer use the browser's built-in AI where present (`lib/aiBrowser.ts`) and otherwise extractive search and key-sentence summaries that download nothing.
- Qwen3 writes these languages directly: English, Chinese, Spanish, French, German, Italian, Portuguese, Russian, Japanese, Korean, Arabic, Turkish, Vietnamese, Thai, Indonesian, Dutch and Polish. Other reply languages go through M2M-100.
- The language list (`lib/lang.ts`) has codes for Whisper, Tesseract and M2M-100 and flags languages that have no translator.
- NLLB-200, Llama 3.2 and Gemma 3 were rejected for licence reasons.

---

## OCR languages

Tesseract language files are self-hosted under `public/vendor` (written by `scripts/vendor.mjs`), so OCR needs no network. Tools that let you choose (Clean Up Scan, Privacy Risk Scanner) show the languages that have a file in the manifest, combinable, with their size. Script detection (`lib/ocrLangs.ts`, `suggestLanguages`) suggests a start set from the page's script and adds English for non-Latin scripts. The Searchable PDF and Handwriting to PDF tools read English.

---

## The app itself

- **Dashboard and navigation** (`src/pages/`, `src/components/Sidebar.tsx`). Tools grouped by the registry categories, Recent and Starred lists, and a client-side router; `/tools/:id` opens a tool.
- **Editor shell** (`src/components/editor/`): page rail, zoom and pan canvas, floating tool bar, inspector, context menu.
- **Command palette** (`src/components/CommandPalette.tsx`): Cmd+K or Ctrl+K opens it, searches tool name, keywords and description; Up and Down move, Enter opens, Escape closes. Tools not ready are disabled.
- **Phone layout** (`src/App.tsx`, `components/Sheet.tsx`): below the large breakpoint the sidebar becomes a top bar and drawer; a bottom tab bar appears below the medium breakpoint; options open in sheets; safe-area insets are honoured. In the editor one finger scrolls, two fingers zoom, a tap selects.
- **Themes and design system** (`src/lib/prefs.ts`, `src/index.css`, `src/components/ui.tsx`): light, dark or system, remembered per device. Pine and mint palette, Host Grotesk and JetBrains Mono, pill actions, shared primitives.
- **Install**: web app manifest for adding to a home screen.

### Keyboard shortcuts

| Keys | Action |
|---|---|
| Cmd or Ctrl + K | Open the command palette |
| V, T, R | In Edit PDF: V select, T text, R add a white cover box |
| Cmd or Ctrl + Z | Undo |
| Shift + Cmd or Ctrl + Z, or Cmd or Ctrl + Y | Redo |
| Delete or Backspace | Delete the selection |
| Arrow keys, with Shift for 10 | Nudge the selection by 1 px |

Shortcuts are ignored while you type in a field. The Scan Editor has its own: V edit words, T add text, R cover, H highlight.

---

## Privacy and security model

- All processing is in the page (pdf.js, pdf-lib, Tesseract.js, transformers.js, jsPDF). There is no upload endpoint.
- No third-party scripts. Libraries, workers, wasm, fonts and OCR data are bundled or self-hosted under `/vendor`.
- Strict CSP in `vercel.json`: `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, no inline scripts, no `eval`. `connect-src` adds only the two Hugging Face hosts for model files. Also `frame-ancestors 'none'`, `object-src 'none'`, `form-action 'none'`, nosniff, no-referrer, COOP and HSTS.
- History (`lib/history.ts`, `lib/historyRuntime.ts`, `pages/HistoryPage.tsx`). Off until you choose Keep on a one-time card. Then the files a tool opens and the results it downloads are kept in IndexedDB for 7 days on this device (300 MB total, 100 MB per file), recorded centrally by `Dropzone` and `download()`. Never recorded: Protect, Unlock, Redact, Auto-Redact, Redaction Checker, Privacy Scanner, password-protected PDFs. Settings has the on/off switch, storage used and Clear history now.
- Preferences (starred, recent, theme, reply language, model choices) stay in local storage.
- Peer-to-peer features go straight between browsers.

---

## Supported file types

PDF everywhere. Images (JPG, PNG, WebP, and GIF or BMP in Images to PDF) for Images to PDF, PDF Filters, Scan Editor, Clean Up Scan and Thumbmark. Word `.doc` or `.docx`, Excel `.xlsx` or `.xls`, PowerPoint `.pptx`, text, Markdown, HTML, CSV, EPUB, and audio (Whisper) are inputs to their converters. Outputs are PDF, JPG, PNG, TIFF, DOCX, XLSX, PPTX, Markdown, HTML, EPUB, ZIP, CSV and PNG. Each drop zone rejects other types and names the accepted ones.

---

## Known limits

The README has the full list in its Limits section. In short: Strong and Extreme compression rasterise text; Clean Up Scan is a reconstruction; Edit PDF substitutes fonts when it must and cannot move every picture; Translate PDF keeps text, not layout; OCR reads print, not handwriting; PDF to Audio cannot save audio; models are hundreds of megabytes; AI answers can be wrong; composed non-Latin PDFs use the regular weight only.
