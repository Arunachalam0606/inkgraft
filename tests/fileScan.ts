// Test helper: does a string survive anywhere in a saved PDF (raw bytes or any inflated stream object)?
import { PDFDocument, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';

const hexOf = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');

export async function fileContains(bytes: Uint8Array, needle: string): Promise<string | null> {
  const hit = (text: string) => text.includes(needle) || text.toLowerCase().replace(/\s/g, '').includes(hexOf(needle));
  if (hit(new TextDecoder('latin1').decode(bytes))) return 'raw file bytes';
  const doc = await PDFDocument.load(bytes);
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    let data: Uint8Array;
    try {
      data = decodePDFRawStream(obj).decode();
    } catch {
      continue;
    }
    if (hit(new TextDecoder('latin1').decode(data))) return `stream ${ref}`;
  }
  return null;
}
