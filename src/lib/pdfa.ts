// Client-side PDF/A-1b and PDF/A-2b normalization (@cantoo/pdf-lib). Pure: works in browser and Node.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
} from '@cantoo/pdf-lib';

export type PdfAPart = '1B' | '2B';

const FORBIDDEN_ACTION_TYPES = new Set([
  '/JavaScript',
  '/Launch',
  '/URI',
  '/GoToR',
  '/GoToE',
  '/SubmitForm',
  '/ImportData',
  '/ResetForm',
  '/Movie',
  '/Sound',
  '/Rendition',
  '/Thread',
  '/RichMediaExecute',
]);

const FORBIDDEN_ANNOT_SUBTYPES = new Set([
  '/Movie',
  '/Sound',
  '/Screen',
  '/RichMedia',
  '/3D',
  '/FileAttachment',
]);

function isForbiddenAction(doc: PDFDocument, obj: unknown): boolean {
  const resolved = obj instanceof PDFRef ? doc.context.lookup(obj) : obj;
  if (!(resolved instanceof PDFDict)) return false;

  const actionType = resolved.get(PDFName.of('S'))?.toString();
  if (actionType && FORBIDDEN_ACTION_TYPES.has(actionType)) return true;

  return resolved.has(PDFName.of('JS')) || resolved.has(PDFName.of('JavaScript'));
}

function cleanPageAnnotations(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    page.node.delete(PDFName.of('AA'));
    page.node.delete(PDFName.of('Trans'));

    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) continue;

    const kept: PDFRef[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const entry = annots.get(i);
      const annotDict =
        entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
      if (!(annotDict instanceof PDFDict)) continue;

      const subtype = annotDict.get(PDFName.of('Subtype'))?.toString();
      if (subtype && FORBIDDEN_ANNOT_SUBTYPES.has(subtype)) {
        if (entry instanceof PDFRef) doc.context.delete(entry);
        continue;
      }

      annotDict.delete(PDFName.of('AA'));
      const action = annotDict.get(PDFName.of('A'));
      if (action && isForbiddenAction(doc, action)) {
        annotDict.delete(PDFName.of('A'));
        if (subtype === '/Link' && !annotDict.has(PDFName.of('Dest'))) {
          if (entry instanceof PDFRef) doc.context.delete(entry);
          continue;
        }
      }

      const pa = annotDict.get(PDFName.of('PA'));
      if (pa && isForbiddenAction(doc, pa)) {
        annotDict.delete(PDFName.of('PA'));
      }

      if (entry instanceof PDFRef) {
        kept.push(entry);
      } else {
        kept.push(doc.context.register(annotDict));
      }
    }

    if (kept.length) {
      page.node.set(PDFName.of('Annots'), doc.context.obj(kept));
    } else {
      page.node.delete(PDFName.of('Annots'));
    }
  }
}

function stripUnsafeObjects(doc: PDFDocument, part: PdfAPart): void {
  const catalog = doc.catalog;
  const catalogKeysToStrip = [
    'Encrypt',
    'Names',
    'OpenAction',
    'AA',
    'JavaScript',
    'JS',
    'URI',
    'SpiderInfo',
    'Legal',
    'Requirements',
    'Collection',
    'Perms',
  ];
  if (part === '1B') {
    catalogKeysToStrip.push('OCProperties');
  }
  for (const key of catalogKeysToStrip) {
    catalog.delete(PDFName.of(key));
  }

  const acroForm = catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (acroForm) {
    acroForm.delete(PDFName.of('XFA'));
    acroForm.delete(PDFName.of('NeedAppearances'));
  }

  cleanPageAnnotations(doc);

  const refsToDelete: PDFRef[] = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const type = obj.dict.get(PDFName.of('Type'))?.toString();
      if (type === '/EmbeddedFile') {
        refsToDelete.push(ref);
        continue;
      }
      obj.dict.delete(PDFName.of('AA'));
      obj.dict.delete(PDFName.of('OPI'));
      continue;
    }

    if (!(obj instanceof PDFDict)) continue;

    obj.delete(PDFName.of('AA'));
    obj.delete(PDFName.of('JS'));
    obj.delete(PDFName.of('JavaScript'));
    obj.delete(PDFName.of('OPI'));
    obj.delete(PDFName.of('EF'));
    obj.delete(PDFName.of('XFA'));

    const dictType = obj.get(PDFName.of('Type'))?.toString();
    const actionType = obj.get(PDFName.of('S'))?.toString();
    if (
      dictType === '/Filespec' ||
      dictType === '/EmbeddedFile' ||
      (actionType && FORBIDDEN_ACTION_TYPES.has(actionType))
    ) {
      refsToDelete.push(ref);
      continue;
    }

    for (const actionKey of ['A', 'PA', 'Next'] as const) {
      const target = obj.get(PDFName.of(actionKey));
      if (target && isForbiddenAction(doc, target)) {
        obj.delete(PDFName.of(actionKey));
      }
    }
  }

  for (const ref of refsToDelete) {
    doc.context.delete(ref);
  }
  delete doc.context.trailerInfo.Encrypt;
}

function copySafeMetadata(src: PDFDocument, out: PDFDocument): void {
  const title = src.getTitle();
  const author = src.getAuthor();
  const subject = src.getSubject();
  const keywords = src.getKeywords();
  const creator = src.getCreator();
  const producer = src.getProducer();
  const created = src.getCreationDate();

  if (title) out.setTitle(title);
  if (author) out.setAuthor(author);
  if (subject) out.setSubject(subject);
  if (keywords) {
    const parsed = keywords
      .split(/[,;]+/)
      .map((k) => k.trim())
      .filter(Boolean);
    if (parsed.length) out.setKeywords(parsed);
  }
  out.setCreator(creator || 'inkgraft');
  out.setProducer(producer || 'inkgraft');
  out.setCreationDate(created ?? new Date());
  out.setModificationDate(new Date());
}

/**
 * Normalize a PDF to PDF/A-1b or PDF/A-2b: rebuilds without encryption,
 * strips JavaScript and external references, embeds an sRGB OutputIntent,
 * and writes synchronized pdfaid XMP metadata.
 */
export async function convertToPdfA(
  bytes: Uint8Array,
  part: PdfAPart = '2B',
): Promise<Uint8Array> {
  let src: PDFDocument;
  try {
    src = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    if (/encrypt/i.test(String(err))) {
      throw new Error(
        'This PDF is password-protected or encrypted. Remove the password first before converting to PDF/A.',
      );
    }
    throw err;
  }

  if (src.isEncrypted) {
    throw new Error(
      'This PDF is encrypted. Remove encryption before converting to PDF/A.',
    );
  }

  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, src.getPageIndices());
  for (const page of pages) {
    out.addPage(page);
  }

  copySafeMetadata(src, out);
  stripUnsafeObjects(out, part);
  out.convertToPDFA({ conformance: part });

  return out.save({
    useObjectStreams: part === '2B',
    rewrite: true,
  });
}
