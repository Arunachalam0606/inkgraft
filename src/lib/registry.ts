import type { LucideIcon } from 'lucide-react';
import {
  ScanText, Camera, Workflow, Files, Layers, Minimize2, FileSearch, Scissors, SplitSquareHorizontal, Trash2, FileOutput,
  LayoutGrid, RotateCw, FlipHorizontal2, Grid2x2, Crop, FileArchive, PenLine, Signature, ClipboardList, EyeOff, Droplets,
  Hash, ListOrdered, PanelTop, Stamp, Contrast, NotebookPen, Image, FileText, FileCode2, FileType, Table, FileImage,
  Type, Images, Tags, AudioLines, Lock, KeyRound, Fingerprint, ShieldCheck, ScanSearch, Columns2, Wrench, Receipt,
  Calculator, FolderCheck, BookOpen, Briefcase, FilePlus2, FileSpreadsheet, Presentation, FileCheck2, ShieldAlert,
  Share2, PenTool, FileCode, Archive, ScanLine, WandSparkles, Bookmark, HardDrive, LockOpen, Sparkles, MessageSquareText, SlidersHorizontal, FileAudio, Languages, Eraser,
} from 'lucide-react';

export type CategoryId = 'scan' | 'pages' | 'edit' | 'to-pdf' | 'from-pdf' | 'security' | 'ai' | 'smart' | 'business' | 'collab';

export interface Tool {
  id: string;
  name: string;
  desc: string;
  category: CategoryId;
  icon: LucideIcon;
  /** false = planned, shown as "Soon" and not openable yet */
  ready: boolean;
  /** opens a standalone page instead of a React tool route */
  href?: string;
  keywords?: string;
}

export const CATEGORIES: { id: CategoryId; name: string }[] = [
  { id: 'scan', name: 'Scan & Workflow' },
  { id: 'pages', name: 'Page Management' },
  { id: 'edit', name: 'Edit & Annotate' },
  { id: 'to-pdf', name: 'Convert → PDF' },
  { id: 'from-pdf', name: 'Convert → Other' },
  { id: 'security', name: 'Security & Privacy' },
  { id: 'ai', name: 'AI Tools' },
  { id: 'smart', name: 'OCR & Smart' },
  { id: 'business', name: 'Business' },
  { id: 'collab', name: 'Collaborate & Share' },
];

const t = (id: string, name: string, desc: string, category: CategoryId, icon: LucideIcon, ready = false, extra: Partial<Tool> = {}): Tool =>
  ({ id, name, desc, category, icon, ready, ...extra });

export const TOOLS: Tool[] = [
  t('scan-editor', 'Scan Editor', 'Edit text in scanned PDFs using letters cloned from the scan itself — same typeface, same ink, same tilt.', 'scan', ScanText, true, { href: '/editor/', keywords: 'inkgraft edit scanned ocr font replace date' }),
  t('scan-document', 'Scan Document', 'Use your camera to scan a document, straighten it and save it as a PDF.', 'scan', Camera, true),
  t('scan-copy', 'Make Scanned Copy', 'Turn a PDF, Word file or images into a realistic scanner copy — tilt, paper tone, grain — with text kept crisp.', 'scan', ScanLine, true, { keywords: 'scanner scanned look photocopy fake scan print' }),
  t('scan-clean', 'Clean Up Scan', 'Rebuild a scan or photo as typed text on a clean white page.', 'scan', WandSparkles, true, { keywords: 'scan clean rebuild retype ocr born digital enhance photo' }),
  t('remove-shadows', 'Remove Shadows & Fingers', 'Flatten shadows and uneven light and paint out fingers at the page edge on photos and scans of documents — images or PDFs, saved as PDF or images.', 'scan', Eraser, true, { keywords: 'shadow finger hand remove clean photo scan whiten paper flat light' }),
  t('workflow', 'Workflow Builder', 'Chain several tools — compress, watermark, number — and run them in one go.', 'scan', Workflow, true),

  t('merge', 'Merge PDFs', 'Combine several PDFs into one, in the order you choose.', 'pages', Files, true, { keywords: 'combine join' }),
  t('split', 'Split PDF', 'Cut a PDF into separate files by page ranges or every N pages.', 'pages', Scissors, true, { keywords: 'separate ranges' }),
  t('split-by-text', 'Split PDF by Text', 'Start a new file at every page that contains a phrase.', 'pages', ScanLine, true, { keywords: 'separate phrase keyword search divide' }),
  t('split-by-bookmarks', 'Split PDF by Bookmarks', 'Save each bookmarked section as its own PDF, named after the bookmark.', 'pages', Bookmark, true, { keywords: 'outline chapters sections divide' }),
  t('split-by-size', 'Split PDF by Size', 'Cut a PDF into parts that each stay under a size limit in MB.', 'pages', HardDrive, true, { keywords: 'mb limit upload divide' }),
  t('compress', 'Compress PDF', 'Shrink a PDF by re-encoding its pages at the quality you pick.', 'pages', Minimize2, true, { keywords: 'reduce size smaller' }),
  t('organize', 'Organize Pages', 'Drag to reorder, rotate or remove pages, with live thumbnails.', 'pages', LayoutGrid, true, { keywords: 'reorder sort arrange' }),
  t('rotate', 'Rotate PDF', 'Rotate every page, or just the ones you pick, by 90°, 180° or 270°.', 'pages', RotateCw, true),
  t('delete-pages', 'Delete Pages', 'Remove pages by clicking them or typing a range.', 'pages', Trash2, true, { keywords: 'remove' }),
  t('extract-pages', 'Extract Pages', 'Pick pages and save them as a new PDF.', 'pages', FileOutput, true, { keywords: 'select save subset' }),
  t('interleave', 'Alternate & Mix', 'Interleave the pages of two PDFs, one page from each in turn.', 'pages', Layers, true),
  t('why-big', 'Why Is My PDF Big?', 'See which images, fonts and pages take up the space.', 'pages', FileSearch, true),
  t('split-half', 'Split Pages in Half', 'Slice every page down the middle — for two-page book scans.', 'pages', SplitSquareHorizontal, true),
  t('flip', 'Flip PDF', 'Mirror pages horizontally, vertically or both.', 'pages', FlipHorizontal2, true),
  t('n-up', 'Pages Per Sheet', 'Put 2, 4, 6, 9 or 16 pages on one sheet to save paper.', 'pages', Grid2x2, true),
  t('crop', 'Crop & Resize', 'Trim margins or fit pages to A4 or Letter.', 'pages', Crop, true),
  t('zip', 'PDFs to ZIP', 'Bundle many PDFs into one ZIP archive.', 'pages', FileArchive, true),

  t('sign', 'Sign PDF', 'Draw or type your signature and place it anywhere on the page.', 'edit', Signature, true, { keywords: 'signature autograph' }),
  t('watermark', 'Add Watermark', 'Stamp text or an image (logo, seal) on your pages — tiled or placed, angle and opacity your way.', 'edit', Droplets, true, { keywords: 'logo image stamp text' }),
  t('page-numbers', 'Add Page Numbers', 'Number pages with your choice of position, format and start.', 'edit', Hash, true),
  t('edit-pdf', 'Edit PDF & Add Signature', 'Edit existing PDF text in-place or in reflowable Document Mode, plus add text, images, and signatures.', 'edit', PenLine, true, { keywords: 'edit text document docx signature' }),
  t('fill-form', 'Fill PDF Form', 'Fill a fillable PDF and lock the answers in.', 'edit', ClipboardList, true),
  t('redact', 'Redact PDF', 'Permanently remove sensitive text and areas.', 'edit', EyeOff, true),
  t('bates', 'Bates Numbering', 'Stamp sequential Bates numbers across documents.', 'edit', ListOrdered, true),
  t('header-footer', 'Headers & Footers', 'Add headers and footers with text, dates and page numbers.', 'edit', PanelTop, true),
  t('flatten', 'Flatten PDF', 'Make forms and annotations permanent.', 'edit', Stamp, true),
  t('pdf-filters', 'PDF Filters', 'Scan-app filters for any PDF or image — Magic colour, B&W, Whiteboard and more — per page or for all.', 'edit', SlidersHorizontal, true, { keywords: 'filter enhance brighten black white grayscale sepia whiteboard clean scan' }),
  t('invert', 'Invert Colours', 'Dark, sepia or high-contrast versions of a PDF.', 'edit', Contrast, true),
  t('handwriting', 'Text to Handwriting', 'Turn typed text into realistic handwritten notes.', 'edit', NotebookPen, true),
  t('pdf-to-handwriting', 'PDF to Handwriting', 'Turn a PDF or typed text into realistic handwritten notes.', 'edit', NotebookPen, true, { keywords: 'handwriting notes pdf' }),
  t('handwriting-to-pdf', 'Handwriting to PDF', 'Convert handwritten pages to typed text, keeping the original layout.', 'edit', ScanText, true, { keywords: 'ocr handwriting scan' }),
  t('thumbmark', 'Thumbmark Maker', 'Photograph or upload a thumbprint and get a clean transparent PNG for forms.', 'edit', Fingerprint, true, { keywords: 'thumbprint fingerprint transparent png' }),

  t('images-to-pdf', 'Images to PDF', 'Turn JPG, PNG and WebP images into one PDF.', 'to-pdf', Image, true, { keywords: 'jpg png photo convert' }),
  t('word-to-pdf', 'Word to PDF', 'Convert .doc and .docx files to PDF with clean formatting.', 'to-pdf', FileText, true, { keywords: 'doc docx word convert' }),
  t('excel-to-pdf', 'Excel to PDF', 'Convert spreadsheets (.xlsx, .xls) to formatted PDF tables.', 'to-pdf', FileSpreadsheet, true, { keywords: 'xlsx xls spreadsheet convert' }),
  t('pptx-to-pdf', 'PowerPoint to PDF', 'Convert .pptx presentations to PDF — no upload, 100% private.', 'to-pdf', Presentation, true, { keywords: 'ppt pptx slides presentation convert' }),
  t('txt-to-pdf', 'Text to PDF', 'Convert plain-text files into clean PDFs.', 'to-pdf', FileText, true),
  t('md-to-pdf', 'Markdown to PDF', 'Convert Markdown into a nicely typeset PDF.', 'to-pdf', FileCode2, true),
  t('html-to-pdf', 'HTML to PDF', 'Convert HTML files into PDFs.', 'to-pdf', FileType, true),
  t('csv-to-pdf', 'CSV ↔ PDF Converter', 'Convert CSV to formatted PDFs or extract tables from PDFs back to CSV.', 'to-pdf', Table, true, { keywords: 'csv table extract' }),
  t('create-pdf', 'Create PDF', 'Write rich text with headings, lists, and images — export as PDF.', 'to-pdf', FilePlus2, true, { keywords: 'editor compose write' }),
  t('resume-builder', 'Resume Builder', 'Build a resume from a template, then export a PDF or LaTeX source.', 'to-pdf', Briefcase, true, { keywords: 'cv latex resume template' }),
  t('ebook-to-pdf', 'eBook to PDF', 'Convert EPUB, TXT & HTML eBooks to beautifully typeset PDFs.', 'to-pdf', BookOpen, true, { keywords: 'epub ebook convert' }),
  t('audio-to-pdf', 'Audio to PDF', 'Transcribe a recording on your device with Whisper, edit the text, and save it as a PDF with optional timestamps.', 'to-pdf', FileAudio, true, { keywords: 'transcribe transcript speech whisper mp3 m4a wav voice meeting lecture podcast' }),

  t('pdf-to-images', 'PDF to JPG / PNG', 'Export every page as a high-quality image, zipped.', 'from-pdf', FileImage, true, { keywords: 'jpg png image export convert' }),
  t('pdf-to-tiff', 'PDF to TIFF', 'Convert every page of a PDF into one multi-page TIFF at 150–300 DPI.', 'from-pdf', FileImage, true, { keywords: 'tiff multipage image' }),
  t('pdf-to-word', 'PDF to Word', 'Convert PDF to editable .docx that keeps the page layout. No upload.', 'from-pdf', FileText, true, { keywords: 'docx word convert' }),
  t('pdf-to-excel', 'PDF to Excel', 'Extract tables and positioned data from PDFs into XLSX spreadsheets.', 'from-pdf', FileSpreadsheet, true, { keywords: 'xlsx excel table' }),
  t('pdf-to-pptx', 'PDF to PowerPoint', 'Convert PDF to editable .pptx presentations — 100% local.', 'from-pdf', Presentation, true, { keywords: 'pptx slides powerpoint' }),
  t('pdf-to-markdown', 'PDF to Markdown', 'Convert PDF headings, lists, and paragraphs into clean Markdown.', 'from-pdf', FileCode, true, { keywords: 'md markdown export' }),
  t('pdf-to-html', 'PDF to HTML', 'Convert PDF to pixel-accurate or semantic HTML.', 'from-pdf', FileCode2, true, { keywords: 'html web export' }),
  t('pdf-to-epub', 'PDF to EPUB', 'Convert PDFs into portable EPUB eBook files for any e-reader.', 'from-pdf', BookOpen, true, { keywords: 'epub ebook reader' }),
  t('pdf-to-pdfa', 'PDF to PDF/A', 'Archive-grade PDF/A-1b or PDF/A-2b with embedded XMP & sRGB OutputIntent.', 'from-pdf', Archive, true, { keywords: 'pdfa archive iso compliance' }),
  t('extract-text', 'Extract Text', 'Copy out all the text of a PDF.', 'from-pdf', Type, true),
  t('extract-images', 'Extract Images', 'Pull out the embedded images at original quality.', 'from-pdf', Images, true),
  t('metadata', 'Edit Metadata', 'Read and rewrite title, author, subject and keywords.', 'from-pdf', Tags, true),
  t('pdf-to-audio', 'PDF to Audio', 'Listen to a PDF read aloud by your browser.', 'from-pdf', AudioLines, true),

  t('encrypt', 'Protect PDF', 'Lock a PDF with a password using strong encryption.', 'security', Lock, true, { keywords: 'password encrypt secure' }),
  t('unlock', 'Remove Password', 'Remove the password from a PDF you can open.', 'security', KeyRound, true, { keywords: 'decrypt unlock password' }),
  t('unlock-restrictions', 'Unlock PDF', 'Remove printing, copying and editing restrictions from a PDF that opens without a password.', 'security', LockOpen, true, { keywords: 'restrictions permissions owner password print copy edit' }),
  t('fingerprint', 'File Fingerprint', 'SHA-256, SHA-512, SHA-1 and MD5 hashes to check a file is unchanged.', 'security', Fingerprint, true),
  t('auto-redact', 'Auto-Redact PII', 'Find and remove Aadhaar, PAN, card numbers, emails and phones.', 'security', ShieldCheck, true),
  t('redaction-checker', 'Redaction Checker', 'Check whether blacked-out text in a PDF is really gone or still recoverable.', 'security', FileCheck2, true, { keywords: 'redact verify audit' }),
  t('privacy-scanner', 'Privacy Risk Scanner', 'Detect Aadhaar, PAN, card numbers & hidden metadata, and export a scrubbed PDF.', 'security', ShieldAlert, true, { keywords: 'pii privacy metadata scan' }),

  t('ai-summarize', 'AI PDF Summarizer', 'Summarize a PDF on your device — with your browser’s built-in AI when it has one, otherwise a private extractive summary.', 'ai', Sparkles, true, { keywords: 'summary summarise tldr key points abstract gemini nano' }),
  t('ai-chat', 'Chat with PDF', 'Ask questions about a PDF and get answers with page citations — retrieved and answered on this device.', 'ai', MessageSquareText, true, { keywords: 'ask question qa search chatbot rag prompt' }),

  t('translate-pdf', 'Translate PDF', 'Translate a PDF into another language on your device. Each sentence is detected on its own, so mixed-language documents work.', 'ai', Languages, true, { keywords: 'translate translation language tamil hindi arabic convert english' }),

  t('ocr', 'Searchable PDF (OCR)', 'Add a hidden text layer to scanned PDFs so you can search and copy.', 'smart', ScanSearch, true, { keywords: 'ocr text recognize searchable' }),
  t('compare', 'Compare PDFs', 'Compare two PDFs side-by-side with both visual pixel diff and line-by-line text diff.', 'smart', Columns2, true, { keywords: 'diff compare text visual' }),
  t('repair', 'Repair PDF', 'Rebuild damaged or broken PDF files.', 'smart', Wrench, true),

  t('gst-invoice', 'GST Invoice', 'Create GST tax invoices with CGST, SGST, IGST and HSN codes.', 'business', Receipt, true),
  t('pos-bill', 'POS Bill', 'Quick shop bills with products, GST and thermal-printer layout.', 'business', Calculator, true),
  t('gst-filing', 'GST Filing Prep', 'Compress and split PDFs to fit GST portal upload limits.', 'business', FolderCheck, true),

  t('p2p-share', 'P2P File Share', 'Send any file directly to another browser over WebRTC. It goes straight between browsers and nothing is uploaded.', 'collab', Share2, true, { keywords: 'webrtc share p2p transfer' }),
  t('collab-whiteboard', 'Collab Whiteboard', 'Real-time P2P WebRTC drawing and annotation canvas. Strokes go straight between browsers and nothing is uploaded.', 'collab', PenTool, true, { keywords: 'whiteboard draw webrtc collab' }),
];

export const toolById = (id: string) => TOOLS.find((x) => x.id === id);
export const toolHref = (tool: Tool) => tool.href ?? `/tools/${tool.id}`;
