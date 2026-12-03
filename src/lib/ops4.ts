// Split-by-content helpers (page text, bookmarks). Take a pdf.js document so they run in the browser and in Node tests.
import type { PDFDocumentProxy } from 'pdfjs-dist';

/** Plain text of every page, whitespace collapsed. */
export async function pageTexts(doc: PDFDocumentProxy) {
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    out.push(tc.items.map((t) => ('str' in t ? t.str : '')).join(' ').replace(/\s+/g, ' ').trim());
  }
  return out;
}

/** Consecutive page groups (0-based); a new group starts at every page that contains `phrase`. Pages before the first match form their own group. */
export function groupsByText(texts: string[], phrase: string, caseSensitive = false) {
  const norm = (s: string) => (caseSensitive ? s : s.toLowerCase());
  const needle = norm(phrase.replace(/\s+/g, ' ').trim());
  if (!needle) return [];
  const groups: number[][] = [];
  texts.forEach((t, i) => {
    if (!groups.length || norm(t).includes(needle)) groups.push([i]);
    else groups[groups.length - 1].push(i);
  });
  return groups;
}

export interface OutlineEntry { title: string; depth: number; page: number } // depth 1 = top level, page 0-based

type RawOutline = { title: string; dest: string | unknown[] | null; items?: RawOutline[] };

/** Flatten the bookmark tree (pre-order) into entries with resolved page numbers; bookmarks without an internal destination are skipped. */
export async function readOutline(doc: PDFDocumentProxy): Promise<OutlineEntry[]> {
  const tree = (await doc.getOutline()) as RawOutline[] | null;
  const out: OutlineEntry[] = [];
  const walk = async (items: RawOutline[], depth: number) => {
    for (const it of items) {
      try {
        const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest;
        const ref = dest?.[0];
        const page = typeof ref === 'number' ? ref : ref && typeof ref === 'object' ? await doc.getPageIndex(ref as never) : -1;
        if (page >= 0) out.push({ title: it.title.trim(), depth, page });
      } catch { /* a dangling destination: skip that bookmark */ }
      if (it.items?.length) await walk(it.items, depth + 1);
    }
  };
  await walk(tree ?? [], 1);
  return out;
}

/** One section per bookmark up to `depth`: from its page to just before the next such bookmark. Bookmarks on an already-used page are merged into the first. */
export function sectionsFromOutline(entries: OutlineEntry[], depth: number, pageCount: number) {
  const picked = entries.filter((e) => e.depth <= depth).filter((e, i, a) => a.findIndex((x) => x.page === e.page) === i).sort((a, b) => a.page - b.page);
  return picked.map((e, i) => {
    const end = i + 1 < picked.length ? picked[i + 1].page : pageCount;
    return { title: e.title, pages: Array.from({ length: end - e.page }, (_, k) => e.page + k) };
  });
}

/** A safe file-name stem: no path or reserved characters, bounded length. */
export const safeName = (s: string, fallback = 'section') => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 60).trim() || fallback;
