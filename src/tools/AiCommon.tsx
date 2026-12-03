import { useEffect, useState } from 'react';
import { Cpu, Search } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { pageText } from './Extract';
import { ocrWords, ocrWorker } from '../lib/raster';

export interface PageText { page: number; text: string }

/** Text of every page; pages with no selectable text (scans) are read with on-device OCR. */
export async function readPages(doc: PDFDocumentProxy, onStatus: (s: string) => void, alive: () => boolean): Promise<{ pages: PageText[]; ocr: number }> {
  const pages: PageText[] = [];
  let ocr = 0;
  let worker: Awaited<ReturnType<typeof ocrWorker>> | undefined;
  try {
    for (let n = 1; n <= doc.numPages && alive(); n++) {
      onStatus(`Reading page ${n} of ${doc.numPages}`);
      let text = await pageText(doc, n);
      if (!text.trim()) {
        onStatus(`Page ${n} is a scan — reading it with on-device OCR (the text engine loads once)`);
        worker ??= await ocrWorker();
        text = (await ocrWords(doc, n, worker)).map((w) => w.text).join(' ');
        ocr++;
      }
      pages.push({ page: n, text });
    }
  } finally { await worker?.terminate(); }
  return { pages, ocr };
}

/** Loads the page texts of an open PDF once; `status` is set while reading. */
export function usePageTexts(doc?: PDFDocumentProxy) {
  const [state, setState] = useState<{ pages: PageText[]; ocr: number }>();
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setState(undefined); setError(undefined);
    if (!doc) return;
    let alive = true;
    readPages(doc, (s) => alive && setStatus(s), () => alive)
      .then((r) => alive && setState(r))
      .catch((e: Error) => alive && setError(`Couldn’t read the text: ${e.message}`))
      .finally(() => alive && setStatus(undefined));
    return () => { alive = false; };
  }, [doc]);
  return { ...state, status, error };
}

/** Says which engine produced a result, so nobody mistakes a search or a ranking for a generative model. */
export function EngineBadge({ builtIn, label }: { builtIn: boolean; label: string }) {
  const Icon = builtIn ? Cpu : Search;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] ${builtIn ? 'border-accent/50 text-fg' : 'border-line-strong text-muted'}`}>
      <Icon className="size-3.5" />{label}
    </span>
  );
}
