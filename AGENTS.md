# AGENTS.md — inkgraft

## Project Overview

**inkgraft** is a 100% client-side, privacy-first PDF toolkit built with **React 19**, **Vite 8**, **TypeScript**, **Tailwind CSS v4**, and **Motion**. All file reading, processing, OCR, and PDF generation happen locally in the browser with zero server uploads.

- **Package manager:** `bun` (preferred for local commands; `package.json` scripts also work with `bun run <script>`).
- **Dev server:** `bun run dev` (`http://localhost:5173/`, runs `node scripts/vendor.mjs` first via `predev`).
- **Build:** `bun run build` (`tsc --noEmit && vite build`).
- **Tests:** `bun run test` (`node test.cjs && node --test tests/*.test.ts`).

---

## Architecture & Directory Layout

| Path | Purpose |
|---|---|
| `src/App.tsx` | Main shell, sidebar/drawer, `CommandPalette` (⌘K / Ctrl+K), client-side router (`usePath`). |
| `src/pages/` | `Dashboard.tsx`, `ListPage.tsx` (Recent / Starred), `ToolPage.tsx` (tool wrapper). |
| `src/lib/registry.ts` | Central catalog of all tools (`TOOLS`, `CATEGORIES`, `FEATURED`, `toolById`, `toolHref`). |
| `src/tools/index.ts` | Lazy-loaded tool component registry mapped by tool `id`. |
| `src/tools/` | Individual tool UIs (`EditPdf.tsx`, `Convert.tsx`, `Batch2.tsx`, `Batch4.tsx`, `Batch5.tsx`, `Business.tsx`, `Scanner.tsx`, `Ocr.tsx`, `Security.tsx`, etc.). |
| `src/lib/` | Pure PDF/image/text logic (`ops.ts`, `ops2.ts`, `ops3.ts`, `pdf.ts`, `compose.ts`, `gst.ts`, `invoicePdf.ts`, `pii.ts`, `raster.ts`, `ranges.ts`, `warp.ts`, `prefs.ts`, `router.ts`). |
| `src/components/` | Shared UI primitives (`ui.tsx`, `OpTool.tsx`, `pages.tsx`, `Sidebar.tsx`, `ToolRow.tsx`, `CommandPalette.tsx`, `Logo.tsx`, `reactbits/`). |
| `src/figure/` | Isometric "graft press" hero figure (`GraftFigure.tsx`, `graft.generated.ts`, `iso.css`, `graft.css`). |
| `public/editor/` | Standalone **Scan Editor** (`index.html`, `app.js`, `textops.js`) — clones glyphs from scanned PDFs for in-place text replacement. |
| `public/vendor/` | Self-hosted runtime libraries copied from `node_modules` by `scripts/vendor.mjs`. |
| `tests/` & `test.cjs` | Node test suites for `textops`, page operations, stamping, security, and OCR text layer. |
| `vercel.json` | Strict CSP (`default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`), COOP, HSTS, and SPA rewrites. |

---

## Core Libraries

- `pdfjs-dist` (`^6.5.438`) — PDF parsing, rendering, text/image extraction (self-hosted worker).
- `@cantoo/pdf-lib` (`^2.11.1`) — PDF creation, page manipulation, encryption, forms, metadata, flattening.
- `jspdf` (`^4.2.1`) — PDF export (used by Scan Editor).
- `tesseract.js` (`^5.1.1`) + `@tesseract.js-data/eng` — On-device OCR.
- `jszip` (`^3.10.2`) — Multi-file / image ZIP bundling.
- `docx`, `mammoth`, `xlsx`, `pptxgenjs` — Client-side Office document parsing & generation (`.docx`, `.xlsx`, `.pptx`).
- `lucide-react` & `motion` — Icons and animations.

---

## Current Tool Categories (`src/lib/registry.ts` — 69 Tools)

1. **Scan & Workflow (`scan`):** `scan-editor` (standalone `/editor/`), `scan-document`, `workflow`
2. **Page Management (`pages`):** `merge`, `split`, `compress`, `organize`, `rotate`, `delete-pages`, `extract-pages`, `interleave`, `why-big`, `split-half`, `flip`, `n-up`, `crop`, `zip`
3. **Edit & Annotate (`edit`):** `sign`, `watermark`, `page-numbers`, `edit-pdf` (In-Place + Document Mode + Signature), `fill-form`, `redact`, `bates`, `header-footer`, `flatten`, `invert`, `handwriting`, `pdf-to-handwriting`, `handwriting-to-pdf`, `thumbmark`
4. **Convert → PDF (`to-pdf`):** `images-to-pdf`, `word-to-pdf`, `excel-to-pdf`, `pptx-to-pdf`, `txt-to-pdf`, `md-to-pdf`, `html-to-pdf`, `csv-to-pdf` (CSV ↔ PDF), `create-pdf`, `resume-builder`, `ebook-to-pdf`
5. **Convert → Other (`from-pdf`):** `pdf-to-images`, `pdf-to-tiff`, `pdf-to-word`, `pdf-to-excel`, `pdf-to-pptx`, `pdf-to-markdown`, `pdf-to-html`, `pdf-to-epub`, `pdf-to-pdfa`, `extract-text`, `extract-images`, `metadata`, `pdf-to-audio`
6. **Security & Privacy (`security`):** `encrypt`, `unlock`, `fingerprint`, `auto-redact`, `redaction-checker`, `privacy-scanner`
7. **OCR & Smart (`smart`):** `ocr`, `compare` (Visual + Text Diff), `repair`
8. **Business (`business`):** `gst-invoice`, `pos-bill`, `gst-filing`
9. **Collaborate & Share (`collab`):** `p2p-share`, `collab-whiteboard`

---

## Coding & Workflow Conventions

- **Frontend-only & client-side privacy:** Never add backend uploads or external third-party scripts; keep CSP (`vercel.json`) intact and self-host any new WASM/worker assets via `scripts/vendor.mjs` if needed.
- **Registry + Lazy Loading:** Every new tool must be registered in `src/lib/registry.ts` and lazy-loaded in `src/tools/index.ts`.
- **Verification:** Always run `bun run build` and `bun run test` after code changes.
