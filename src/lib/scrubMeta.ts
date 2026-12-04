import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream } from '@cantoo/pdf-lib';

const N = PDFName.of;
const KEEP_ANNOTS = new Set(['Link', 'Widget']);
const ANNOT_PERSONAL = ['T', 'Contents', 'RC', 'M', 'CreationDate'];

/** Delete a key and, when it pointed at an indirect object, the object too (or the writer still saves it). */
function drop(doc: PDFDocument, d: PDFDict, key: string) {
  const v = d.get(N(key));
  if (v instanceof PDFRef) doc.context.delete(v);
  d.delete(N(key));
}

const dictOf = (v: unknown): PDFDict | undefined =>
  v instanceof PDFDict ? v : v instanceof PDFStream ? v.dict : undefined;

const isJs = (doc: PDFDocument, action: unknown) => {
  const a = dictOf(doc.context.lookup(action as never));
  return a?.lookup(N('S')) === N('JavaScript');
};

/** Remove /AA entries whose action is JavaScript; drop the dict when nothing is left. */
function stripAA(doc: PDFDocument, d: PDFDict) {
  const aa = d.lookupMaybe(N('AA'), PDFDict);
  if (!aa) return;
  for (const k of aa.keys()) if (isJs(doc, aa.get(k))) aa.delete(k);
  if (aa.keys().length === 0) d.delete(N('AA'));
}

/** Strip /Metadata from XObjects reachable through a resources dict (forms recurse). */
function scrubResources(doc: PDFDocument, res: PDFDict | undefined, seen: Set<unknown>) {
  const xo = res?.lookupMaybe(N('XObject'), PDFDict);
  if (!xo) return;
  for (const k of xo.keys()) {
    const ref = xo.get(k);
    if (seen.has(ref)) continue;
    seen.add(ref);
    const s = doc.context.lookup(ref);
    if (!(s instanceof PDFStream)) continue;
    drop(doc, s.dict, 'Metadata');
    drop(doc, s.dict, 'PieceInfo');
    scrubResources(doc, s.dict.lookupMaybe(N('Resources'), PDFDict), seen);
  }
}

/**
 * Remove identifying metadata: the whole Info dictionary (dates and custom keys too), XMP on the catalog, pages and
 * XObjects, PieceInfo, embedded files, JavaScript, and author/comment text on markup annotations.
 * Links, form fields and named destinations stay. Throws on encrypted input (saving it would corrupt the file).
 */
export function scrubMetadata(doc: PDFDocument) {
  if (doc.isEncrypted) throw new Error('This PDF is password-protected. Remove the password with the Unlock tool first, then clean it.');
  const ctx = doc.context, cat = doc.catalog;

  const oldInfo = ctx.trailerInfo.Info;
  if (oldInfo instanceof PDFRef) ctx.delete(oldInfo);
  ctx.trailerInfo.Info = ctx.register(ctx.obj({}));

  drop(doc, cat, 'Metadata');
  drop(doc, cat, 'PieceInfo');
  const names = cat.lookupMaybe(N('Names'), PDFDict);
  if (names) { drop(doc, names, 'EmbeddedFiles'); drop(doc, names, 'JavaScript'); }
  if (isJs(doc, cat.get(N('OpenAction')))) drop(doc, cat, 'OpenAction');
  stripAA(doc, cat);

  const seen = new Set<unknown>();
  for (const page of doc.getPages()) {
    const p = page.node;
    drop(doc, p, 'Metadata');
    drop(doc, p, 'PieceInfo');
    stripAA(doc, p);
    scrubResources(doc, p.lookupMaybe(N('Resources'), PDFDict), seen);
    const annots = p.lookupMaybe(N('Annots'), PDFArray);
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots!.lookupMaybe(i, PDFDict);
      if (!a) continue;
      stripAA(doc, a);
      if (isJs(doc, a.get(N('A')))) a.delete(N('A'));
      const sub = a.lookupMaybe(N('Subtype'), PDFName)?.decodeText();
      if (sub && KEEP_ANNOTS.has(sub)) continue;
      for (const k of ANNOT_PERSONAL) a.delete(N(k));
    }
  }
}
