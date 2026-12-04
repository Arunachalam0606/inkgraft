import { PDFDocument, PDFName, PDFRef } from '@cantoo/pdf-lib';

/** Blank the Info fields and drop the XMP stream (object and catalog link, or the writer still saves it). */
export function scrubMetadata(doc: PDFDocument) {
  doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setCreator(''); doc.setProducer('');
  const m = doc.catalog.get(PDFName.of('Metadata'));
  if (m instanceof PDFRef) doc.context.delete(m);
  doc.catalog.delete(PDFName.of('Metadata'));
}
