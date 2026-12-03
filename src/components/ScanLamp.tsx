import type { ReactNode } from 'react';
import './scanLamp.css';

/** A blank page with ruled lines, for when there is no real page to sweep (model download, audio). */
function Sheet() {
  return (
    <div className="aspect-[1/1.2] w-[180px] max-w-full rounded-[3px] bg-[#fcfcfa] p-5">
      {[92, 86, 95, 70, 0, 90, 83, 94, 60, 0, 88, 92].map((w, i) => w ? <div key={i} className="my-1.5 h-[5px] rounded-sm bg-[#2a2a2a] opacity-70" style={{ width: `${w}%` }} /> : <div key={i} className="h-3" />)}
    </div>
  );
}

/**
 * The shared "working" state: a lamp sweeping over `children` (a page thumbnail, streaming text) or a blank sheet,
 * with a mono status line ("Reading page 3 of 12"). Pass `progress` (0..1) only when it is really measured, e.g. bytes downloaded;
 * `wide` lets the lamp span the full width (text content) instead of hugging a page.
 */
export function ScanLamp({ status, progress, children, wide, className = '' }: { status: ReactNode; progress?: number; children?: ReactNode; wide?: boolean; className?: string }) {
  return (
    <div className={`scan-lamp ${className}`} role="status" aria-live="polite">
      <div className={`scan-lamp__glass rounded-xl ${wide ? 'block' : 'inline-block max-w-full align-top'}`}>
        {children ?? <Sheet />}
        <div className="scan-lamp__bar" aria-hidden />
      </div>
      <p className="mt-2.5 flex items-center gap-2.5 font-mono text-[12px] text-muted"><span className="scan-lamp__dot" aria-hidden />{status}</p>
      {progress !== undefined && <div className="scan-lamp__meter mt-2 max-w-[320px]"><i style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }} /></div>}
    </div>
  );
}
