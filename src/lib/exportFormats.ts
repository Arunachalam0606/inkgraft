import JSZip from 'jszip';
import * as XLSX from 'xlsx';

export type ExportFormat = 'pdf' | 'docx' | 'txt' | 'csv' | 'png' | 'jpg' | 'zip';
export interface Exported { data: Uint8Array | Blob; name: string; type: string }

export const EXPORT_FORMATS: { value: ExportFormat; label: string; ext: string; type: string }[] = [
  { value: 'pdf', label: 'PDF', ext: 'pdf', type: 'application/pdf' },
  { value: 'docx', label: 'Word', ext: 'docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { value: 'txt', label: 'Text', ext: 'txt', type: 'text/plain' },
  { value: 'csv', label: 'CSV', ext: 'csv', type: 'text/csv' },
  { value: 'png', label: 'PNG', ext: 'png', type: 'image/png' },
  { value: 'jpg', label: 'JPG', ext: 'jpg', type: 'image/jpeg' },
  { value: 'zip', label: 'ZIP', ext: 'zip', type: 'application/zip' },
];

const NUMERIC = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

/** Text that a spreadsheet would run as a formula: it starts with a tab or CR, or with = + - @ after any spaces, and is not a plain number. */
export const isFormulaText = (v: string) => (/^[\t\r]/.test(v) || /^\s*[=+\-@]/.test(v)) && !NUMERIC.test(v.trim());

/** CSV of every sheet of an .xlsx, one after the other. Text cells that could run as formulas get a leading quote. */
export function csvFromXlsx(xlsx: Uint8Array) {
  const wb = XLSX.read(xlsx, { type: 'array' });
  return wb.SheetNames.map((n) => {
    const sheet = wb.Sheets[n];
    for (const [addr, cell] of Object.entries(sheet)) {
      if (addr[0] !== '!' && cell.t === 's' && typeof cell.v === 'string' && isFormulaText(cell.v)) cell.v = cell.w = `'${cell.v}`;
    }
    return XLSX.utils.sheet_to_csv(sheet, { forceQuotes: true }) // quoted so a ; delimiter cannot split a cell into a formula;
  }).join('\n');
}

/** A file name that is safe on every OS: no separators or control characters, no Windows device names, at most 120 characters. */
export const safe = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120).replace(/[. ]+$/, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i, '_$1$2') || 'document';

const MAX_SIDE = 4096;
const MAX_IMAGE_PAGES = 200;

/** Zip of named files. */
export async function zipFiles(files: { name: string; data: Uint8Array | Blob | string }[]) {
  const zip = new JSZip();
  for (const f of files) zip.file(safe(f.name), f.data);
  return zip.generateAsync({ type: 'uint8array' });
}

const meta = (f: ExportFormat) => EXPORT_FORMATS.find((x) => x.value === f)!;

/** shortcut: images are rendered at 150 DPI; one page gives one image, several pages give a zip of images. */
export async function exportPdf(bytes: Uint8Array, format: ExportFormat, name: string): Promise<Exported> {
  const base = safe(name);
  const { ext, type } = meta(format);
  const out = (data: Uint8Array | Blob, e = ext, t = type): Exported => ({ data, name: `${base}.${e}`, type: t });
  if (format === 'pdf') return out(bytes);
  const { openPdf, renderPage } = await import('./pdf');
  if (format === 'docx') return out(await (await import('./pdfToOffice')).pdfToWord(bytes, { renderArt: (await import('./pageArt')).renderArt })); // the picture of kept words, drawings and photos
  if (format === 'csv') {
    const xlsx = await (await import('./pdfToOffice')).pdfToExcel(bytes, { singleSheet: true });
    return out(new Blob([csvFromXlsx(xlsx)], { type }));
  }
  const doc = await openPdf(bytes.slice());
  try {
    const text = async () => {
      const pages: string[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const tc = await (await doc.getPage(n)).getTextContent();
        pages.push(tc.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('').trim());
      }
      return pages.join('\n\n');
    };
    if (format === 'txt') return out(new Blob([await text()], { type }));
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    if (doc.numPages > MAX_IMAGE_PAGES) throw new Error(`Too many pages to export as images (${doc.numPages}). The limit is ${MAX_IMAGE_PAGES}.`);
    const images: { name: string; data: Blob }[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 });
      const c = await renderPage(doc, n, { scale: Math.min(150 / 72, MAX_SIDE / Math.max(width, height)) });
      const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode the page'))), format === 'zip' ? 'image/jpeg' : mime, 0.9));
      c.width = c.height = 0;
      images.push({ name: `${base}-${n}.${format === 'png' ? 'png' : 'jpg'}`, data: blob });
      if (doc.numPages === 1 && (format === 'png' || format === 'jpg')) return out(blob);
    }
    if (format === 'zip') return out(await zipFiles([{ name: `${base}.pdf`, data: bytes }, { name: `${base}.txt`, data: await text() }, ...images]));
    return out(await zipFiles(images), 'zip', 'application/zip');
  } finally { void doc.loadingTask.destroy(); }
}
