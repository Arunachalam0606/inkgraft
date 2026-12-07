import type { CategoryId } from './registry';
import type { FileKind } from '../components/ui';

export interface TileSpec { title: string; desc: string; ids: string[]; cat?: CategoryId; tone?: 'pine' | 'mint'; wide?: boolean; note?: string; flow?: [FileKind[], FileKind[]] }

export const TILES: TileSpec[] = [
  { title: 'Convert from PDF', desc: 'Editable Word, Excel and PowerPoint files, rebuilt from the page.', cat: 'from-pdf', wide: true, note: 'Download as Word, Text, CSV, PNG, JPG or ZIP.', flow: [['PDF'], ['DOC', 'XLS', 'PPT', 'MD']],
    ids: ['pdf-to-word', 'pdf-to-excel', 'pdf-to-pptx', 'pdf-to-markdown', 'pdf-to-pdfa', 'pdf-to-epub'] },
  { title: 'Edit in place', desc: 'Real text in its own font, with a sidebar to match.', tone: 'pine', ids: ['edit-pdf', 'sign', 'redact', 'fill-form'] },
  { title: 'Make it look scanned', desc: 'Office, photocopier or phone looks, or clean a scan up.', cat: 'scan', note: 'Drag a before and after slider to check each result.', ids: ['scan-copy', 'pdf-filters', 'scan-document', 'scan-clean', 'remove-shadows'] },
  { title: 'Pages', desc: 'Merge, split by text, bookmarks or size.', cat: 'pages', ids: ['merge', 'split', 'organize', 'compress'] },
  { title: 'Ask your PDF', desc: 'Summaries and answers from a model that runs on your device.', tone: 'mint', ids: ['ai-chat', 'ai-summarize', 'audio-to-pdf'] },
  { title: 'Convert to PDF', desc: 'Office files, images, eBooks and audio in, a clean PDF out.', cat: 'to-pdf', wide: true, flow: [['DOC', 'XLS', 'PPT', 'IMG', 'EPUB', 'AUDIO'], ['PDF']],
    ids: ['word-to-pdf', 'excel-to-pdf', 'pptx-to-pdf', 'images-to-pdf', 'ebook-to-pdf', 'audio-to-pdf'] },
  { title: 'Security', desc: 'Protect, unlock, auto-redact and check redactions.', cat: 'security', ids: ['encrypt', 'unlock', 'auto-redact', 'fingerprint'] },
];
