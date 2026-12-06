# AGENTS.md — inkgraft

## Project overview

**inkgraft** is a 100% client-side, privacy-first PDF toolkit built with **React 19**, **Vite 8**, **TypeScript**, **Tailwind CSS v4** and **Motion**. File reading, processing, OCR, on-device AI and PDF generation all happen in the browser. Nothing is uploaded.

- **Package manager:** `npm` (not bun).
- **Dev server:** `npm run dev` (`http://localhost:5173/`; `predev` runs `node scripts/vendor.mjs` first).
- **Build:** `npm run build` (`tsc --noEmit && vite build`; `prebuild` runs the vendor script).
- **Tests:** `npm test` (`node test.cjs && node --test tests/*.test.ts`).
- **Preview with production headers:** `npm run build && npx vite preview`.

Working rules (branches, commits, security, design, skills) are in `CLAUDE.md`. User-facing docs are in `README.md`.

---

## Architecture and directory layout

| Path | Purpose |
|---|---|
| `src/App.tsx` | App shell, sidebar, mobile tab bar, `CommandPalette` (⌘K / Ctrl+K), client-side router (`usePath`). |
| `src/pages/` | `Dashboard.tsx`, `ListPage.tsx` (Recent / Starred), `ToolPage.tsx` (tool wrapper). |
| `src/lib/registry.ts` | Central catalog of all tools (`TOOLS`, `CATEGORIES`, `toolById`, `toolHref`). The source of truth for the tool count. |
| `src/tools/index.ts` | Lazy-loaded tool component map, keyed by tool `id`. |
| `src/tools/` | One UI per tool (`EditPdf.tsx`, `EditPdfInPlace.tsx`, `Convert.tsx`, `OfficeConvert.tsx`, `FormatConvert.tsx`, `Batch2/4/5.tsx`, `Business.tsx`, `Scanner.tsx`, `ScanCopy.tsx`, `Ocr.tsx`, `Security*.tsx`, `AiChat.tsx`, `AiSummarize.tsx`, `TranslatePdf.tsx`, `AudioToPdf.tsx`, …). `AiCommon.tsx` holds the shared AI hooks and panels. |
| `src/components/` | Shared UI: `ui.tsx` (primitives), `Workspace.tsx`, `OpTool.tsx`, `Sheet.tsx`, `ScanLamp.tsx`, `LangPicker.tsx`, `Filters.tsx`, `Sidebar.tsx`, `ToolRow.tsx`, `CommandPalette.tsx`, `Logo.tsx`, `pages.tsx`. |
| `src/components/editor/` | The editor shell: `EditorShell`, `PageRail`, `CanvasViewport` (zoom and pan), `ToolBar`, `Inspector`, `ContextMenu`, `useEditorShortcuts`. |
| `src/hooks/` | `useInlinePdfEditor.ts` (inline text editing state), `useEditPdfLogic.ts`. |
| `src/figure/` | The landing figure, the graft press (`GraftFigure.tsx` and its styles). |
| `public/editor/` | Standalone **Scan Editor** (`index.html`, `app.js`, `textops.js`): clones glyphs from scanned pages. |
| `public/vendor/` | Self-hosted runtime assets copied from `node_modules` by `scripts/vendor.mjs` (pdf.js worker, ONNX runtime wasm, Tesseract and 45 language files, jsPDF, fonts). |
| `tests/` and `test.cjs` | node:test suites for pure logic. |
| `vercel.json` | Strict CSP, COOP, HSTS and the SPA rewrites. |
| `licenses/fonts/`, `THIRD_PARTY_NOTICES.md` | Licence texts and the list of dependencies, fonts and models. |

### `src/lib/` by area

- **PDF operations:** `ops.ts`, `ops2.ts`, `ops3.ts`, `ops4.ts` (pages, stamps, encryption, forms, workflows), `pdf.ts`, `ranges.ts`, `pdfa.ts`, `scrubMeta.ts`, `tiff.ts`, `epub.ts`.
- **Text-editing engine (Edit PDF):** `pdfEdit.ts`, `pdfTextEdit.ts`, `pdfContent.ts` (content-stream parsing and rewriting), `pdfFonts.ts` (font programs), `fontFallback.ts` (embedded font, look-alike, open-font tiers), `glyphEngine.ts` (glyph cloning), `openFonts.ts`, `woff.ts`.
- **Composing text into PDFs:** `compose.ts` (layout engine, bidi), `composeFonts.ts` (a Noto Sans font per script), `invoicePdf.ts`, `gst.ts`, `officeToPdf.ts`, `pdfToOffice.ts`.
- **Raster, scan and OCR:** `raster.ts` (page rendering, Tesseract worker), `ocrLangs.ts`, `edges.ts`, `warp.ts`, `scanLook.ts`, `filters.ts`, `shadowClean.ts` (shadow and finger removal, pure), `redactionCheck.ts`, `pii.ts`, `textDiff.ts`, `md5.ts`, `rebuild.ts` (Clean Up Scan planning, pure), `rebuildFaces.ts` (face and weight matching), `rebuildPdf.ts`.
- **Languages:** `lang.ts` (115 languages with codes for Whisper, Tesseract and M2M-100; `detectLanguage`, `segments`, `replyPath`), `script.ts` (script detection, runs), `translate.ts` (segmenting and translating text).
- **On-device AI:** `localAi.ts` (client) and `localAi.worker.ts` (the only place `@huggingface/transformers` may be imported), `llm.ts` (model catalog and prompts), `aiRetrieve.ts` (BM25 plus embeddings), `aiSummarize.ts`, `aiBrowser.ts` (Chrome built-in AI), `audio.ts`.
- **App:** `registry.ts`, `families.ts`, `prefs.ts` (theme and preferences), `router.ts`, `site.ts` (`VITE_REPO_URL`), `ice.ts` (P2P).

---

## Tool categories (`src/lib/registry.ts`, 80 tools)

`scan` Scan & Workflow (5) · `pages` Page Management (17) · `edit` Edit & Annotate (15) · `to-pdf` Convert → PDF (12) · `from-pdf` Convert → Other (13) · `security` Security & Privacy (7) · `ai` AI Tools (3: `ai-summarize`, `ai-chat`, `translate-pdf`) · `smart` OCR & Smart (3) · `business` Business (3) · `collab` Collaborate & Share (2).

Read the registry for the current list; do not trust a number written elsewhere.

---

## Core libraries

- `pdfjs-dist` — parsing, rendering, text and image extraction (self-hosted worker).
- `@cantoo/pdf-lib` and `@cantoo/fontkit` — creation, page manipulation, encryption, forms, embedded fonts.
- `jspdf` — export in the Scan Editor.
- `tesseract.js` and self-hosted `@tesseract.js-data/*` — OCR in 45 languages.
- `@huggingface/transformers` — local models, only inside `localAi.worker.ts`.
- `jszip`, `docx`, `mammoth`, `xlsx` (patched SheetJS), `pptxgenjs` — Office files and archives.
- `lucide-react`, `motion` — icons and animation. Fonts come from `@fontsource*` packages.

---

## Conventions

- **Client-side only.** No backend uploads and no third-party scripts. Keep the CSP in `vercel.json` intact. Self-host any new wasm, worker or font through `scripts/vendor.mjs`.
- **Registry and lazy loading.** A new tool is registered in `src/lib/registry.ts` and lazy-loaded in `src/tools/index.ts`.
- **Pure logic in `src/lib/`** with a node:test test in `tests/`.
- **Language-agnostic.** Nothing is specific to one language or script. Work per segment or run, not per document.
- **Dependencies and fonts** are listed in `THIRD_PARTY_NOTICES.md` (fonts also in `licenses/fonts/`) in the same commit.
- **Verification.** Run `npm test` and `npm run build` after code changes.
