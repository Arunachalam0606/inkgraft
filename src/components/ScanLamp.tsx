import { motion } from 'motion/react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { renderPage } from '../lib/pdf';

/**
 * The shared progress state for page-processing jobs: a pine bed, the real page under a mint lamp that sweeps
 * down it, and the output revealed under the lamp. A mono status line says what is happening, with real
 * counts only ("Page 2 of 6 · Reading text"), never a made-up percentage.
 *
 * Give it the page as `src` (an image URL) or as `doc` + `page` to render it here. `after` is the output
 * image when the job can show one; without it the revealed layer is the page in the job's `look`.
 */
export function ScanLamp({ src, after, doc, page = 1, status, detail, look = 'plain', progress, children, wide, className = '' }: {
  src?: string; after?: string; doc?: PDFDocumentProxy; page?: number; status: ReactNode; detail?: string; look?: 'plain' | 'scan' | 'ink';
  /** 0..1, only when really measured (bytes downloaded, chunks done). */
  progress?: number;
  /** Replaces the page: a thumbnail or streaming text that the lamp sweeps over. `wide` lets it span the full width. */
  children?: ReactNode; wide?: boolean; className?: string;
}) {
  const [own, setOwn] = useState<string>();
  const sheet = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(420);
  useEffect(() => {
    if (src || !doc) return;
    let alive = true;
    void renderPage(doc, Math.min(page, doc.numPages), { width: 520 }).then((c) => { if (alive) setOwn(c.toDataURL('image/jpeg', 0.85)); }).catch(() => undefined);
    return () => { alive = false; };
  }, [src, doc, page]);
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const img = src ?? own;
  const treat = look === 'scan' ? 'grayscale(1) contrast(1.3)' : look === 'ink' ? 'grayscale(1) contrast(1.6) brightness(1.05)' : 'saturate(0.9) contrast(1.05)';

  return (
    <motion.div role="status" aria-live="polite" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}
      className={`relative isolate grid transform-gpu place-items-center overflow-hidden rounded-[20px] bg-pine px-6 pt-8 pb-16 ${children ? '' : 'min-h-[420px] sm:min-h-[520px]'} ${className}`}>
      <span aria-hidden className="pointer-events-none absolute inset-3.5 rounded-[12px] bg-[linear-gradient(115deg,#ffffff0d,transparent_35%)] shadow-[inset_0_0_0_1px_#ffffff14]" />
      <div ref={sheet} style={{ '--h': `${h}px` } as CSSProperties}
        className={`relative overflow-hidden rounded-[2px] bg-paper shadow-[0_30px_60px_-20px_#000] ${children ? (wide ? 'w-full p-5 text-paper-ink' : 'w-fit max-w-full') : 'aspect-[1/1.414] w-[min(100%,330px)]'}`}>
        {children ? children : img ? <img src={img} alt="" className="absolute inset-0 size-full object-cover object-top" /> : <PaperLines />}
        {!children && <div className="ig-reveal absolute inset-0 bg-[#f1efe9]">
          {after ? <img src={after} alt="" className="absolute inset-0 size-full object-cover object-top" />
            : img ? <img src={img} alt="" className="absolute inset-0 size-full rotate-[-0.4deg] scale-[1.01] object-cover object-top" style={{ filter: treat }} />
            : <PaperLines />}
        </div>}
        <div className="ig-lamp" />
      </div>
      <div className="absolute inset-x-5 bottom-[18px] flex items-center justify-between gap-4 font-mono text-[12px] text-[#cfcfcf]">
        <span className="flex min-w-0 items-center gap-2"><i className="ig-live-dot size-[7px] shrink-0 rounded-full bg-mint" /><span className="truncate">{status}</span></span>
        {detail && <span className="hidden shrink-0 sm:inline">{detail}</span>}
      </div>
      {progress !== undefined && <i aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] origin-left bg-mint transition-transform duration-200 ease-out" style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }} />}
    </motion.div>
  );
}

/** Placeholder text lines while the real page renders. */
function PaperLines() {
  return (
    <div className="absolute inset-0 px-[8%] py-[9%]" aria-hidden>
      <span className="mb-3 block h-2 w-2/5 rounded-full bg-[#2b2b2b]" />
      {[94, 88, 96, 72, 0, 91, 85, 93, 58, 0, 89, 95, 40].map((w, i) => (w ? <span key={i} className="my-[7px] block h-1 rounded-full bg-[#2b2b2b] opacity-80" style={{ width: `${w}%` }} /> : <br key={i} />))}
    </div>
  );
}
