import { AnimatePresence, motion } from 'motion/react';
import { ZoomButton } from './Zoom';
import { Camera, ChevronDown, Loader2, X } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { formatBytes, renderPage } from '../lib/pdf';
import { navigate } from '../lib/router';
import { samplePdf } from '../lib/sample';
import { noteInputs, noteRemoved, takePreload } from '../lib/historyRuntime';

/** Strong ease-out for enter/exit (emil-design-eng). Matches --ease-out in index.css. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const ease = EASE_OUT;

// ---------------------------------------------------------------- file types

export type FileKind = 'PDF' | 'DOC' | 'XLS' | 'PPT' | 'IMG' | 'MD' | 'TXT' | 'CSV' | 'HTML' | 'EPUB' | 'AUDIO' | 'ZIP' | 'FILE';
const EXT: Record<string, FileKind> = {
  pdf: 'PDF', doc: 'DOC', docx: 'DOC', odt: 'DOC', rtf: 'DOC', xls: 'XLS', xlsx: 'XLS', ods: 'XLS', ppt: 'PPT', pptx: 'PPT', odp: 'PPT',
  png: 'IMG', jpg: 'IMG', jpeg: 'IMG', webp: 'IMG', gif: 'IMG', bmp: 'IMG', tif: 'IMG', tiff: 'IMG', svg: 'IMG', heic: 'IMG', avif: 'IMG',
  md: 'MD', markdown: 'MD', txt: 'TXT', csv: 'CSV', tsv: 'CSV', html: 'HTML', htm: 'HTML', epub: 'EPUB', mobi: 'EPUB', fb2: 'EPUB',
  mp3: 'AUDIO', wav: 'AUDIO', m4a: 'AUDIO', ogg: 'AUDIO', zip: 'ZIP',
};
const MARK: Record<FileKind, string> = {
  PDF: 'var(--f-pdf)', DOC: 'var(--f-doc)', XLS: 'var(--f-xls)', PPT: 'var(--f-ppt)', IMG: 'var(--f-img)', MD: 'var(--f-md)', TXT: 'var(--f-md)',
  CSV: 'var(--f-xls)', HTML: 'var(--f-ppt)', EPUB: 'var(--f-epub)', AUDIO: 'var(--f-mp3)', ZIP: 'var(--f-img)', FILE: 'var(--f-img)',
};
const extOf = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();

/** What a file really is, from its extension first and its MIME type second. */
export function fileKind(name: string, mime = ''): FileKind {
  const byExt = EXT[extOf(name)];
  if (byExt) return byExt;
  if (mime === 'application/pdf') return 'PDF';
  if (mime.startsWith('image/')) return 'IMG';
  if (mime.startsWith('audio/')) return 'AUDIO';
  if (mime.includes('wordprocessingml') || mime === 'application/msword') return 'DOC';
  if (mime.includes('spreadsheetml') || mime.includes('ms-excel')) return 'XLS';
  if (mime.includes('presentationml') || mime.includes('ms-powerpoint')) return 'PPT';
  if (mime.startsWith('text/')) return 'TXT';
  return 'FILE';
}
/** The label printed on the icon: the real extension when short (PNG, JPG, DOCX), else the kind. */
export const badgeOf = (name: string, kind: FileKind) => { const e = extOf(name).toUpperCase(); return e && e.length <= 4 ? e : kind === 'AUDIO' ? 'MP3' : kind; };

/** A sheet of paper with a coloured band naming its type (PDF red, DOC blue, XLS green, PPT orange, image grey, MD ink). */
export function FileIcon({ kind, label, className = 'h-[38px] w-[30px]' }: { kind: FileKind; label?: string; className?: string }) {
  const text = label ?? kind;
  const w = Math.max(24, 8 + text.length * 5.6);
  return (
    <svg viewBox="0 0 40 50" className={`shrink-0 ${className}`} aria-hidden>
      <path d="M4 0h22l14 14v32a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4z" fill="#fff" />
      <path d="M26 0l14 14H30a4 4 0 0 1-4-4z" fill="#0000001f" />
      <path d="M4 .5h22L39.5 14v32a3.5 3.5 0 0 1-3.5 3.5H4A3.5 3.5 0 0 1 .5 46V4A3.5 3.5 0 0 1 4 .5z" fill="none" stroke="#0000001a" />
      <rect x="0" y="27" width={w} height="14" rx="3" fill={MARK[kind]} />
      <text x={w / 2} y="37.2" textAnchor="middle" fontFamily="Host Grotesk Variable, system-ui" fontWeight="700" fontSize="8.2" fill="#fff">{text}</text>
    </svg>
  );
}

/** Image thumbnail for picture files (cheap: an object URL), the type icon for everything else. */
function FileThumb({ file }: { file: File }) {
  const kind = fileKind(file.name, file.type);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (kind !== 'IMG' || file.size > 25e6 || /svg|heic|tiff?/i.test(file.type + file.name)) return;
    const u = URL.createObjectURL(file); setUrl(u);
    return () => { URL.revokeObjectURL(u); setUrl(undefined); };
  }, [file, kind]);
  if (url) return <span className="h-[38px] w-[30px] shrink-0 overflow-hidden rounded-[4px] bg-paper shadow-[0_0_0_1px_#0000001a]"><img src={url} alt="" className="size-full object-cover" /></span>;
  return <FileIcon kind={kind} label={badgeOf(file.name, kind)} />;
}

export function FileChip({ file, onRemove, extra }: { file: File; onRemove?: () => void; extra?: ReactNode }) {
  return (
    <div className="flex min-h-[58px] items-center gap-3 rounded-[14px] bg-raised px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--line)]">
      <FileThumb file={file} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14.5px]">{file.name}</span>
        <span className="block truncate font-mono text-[11.5px] text-muted">{formatBytes(file.size)}{extra}</span>
      </span>
      {onRemove && (
        <button onClick={() => { noteRemoved(file); onRemove(); }} aria-label={`Remove ${file.name}`} className="grid size-9 shrink-0 place-items-center rounded-full text-faint transition-colors hover:bg-surface hover:text-fg active:bg-surface-2 pointer-coarse:size-11">
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- whole-page drop target

export interface DropTarget { take: (files: File[]) => void; readonly accept: string; readonly multiple: boolean }
interface DropCtx { register: (t: DropTarget) => () => void }
export const DropContext = createContext<DropCtx | null>(null);

/** Does a file satisfy an `accept` string ("application/pdf,.pdf", "image/*", "" for anything)? */
export const accepts = (f: File, accept: string) => !accept || accept.split(',').map((a) => a.trim().toLowerCase()).some((a) =>
  a.startsWith('.') ? f.name.toLowerCase().endsWith(a) : a.endsWith('/*') ? f.type.startsWith(a.slice(0, -1)) : f.type === a);

/** Plain words for an accept string, for the rejection message: "PDF files", "images", "DOCX or ODT files". */
export function acceptWords(accept: string) {
  const parts = accept.split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (!parts.length) return 'files';
  if (parts.every((a) => a === 'application/pdf' || a === '.pdf')) return 'PDF files';
  if (parts.every((a) => a.startsWith('image/') || /^\.(png|jpe?g|webp|gif|bmp|tiff?|heic|avif)$/.test(a))) return 'images';
  const exts = [...new Set(parts.filter((a) => a.startsWith('.')).map((a) => a.slice(1).toUpperCase()))];
  return exts.length ? `${exts.slice(0, -1).join(', ')}${exts.length > 1 ? ' or ' : ''}${exts[exts.length - 1]} files` : 'files of this type';
}

/** Split dropped files into the ones a target takes and a friendly sentence about the rest. */
export function sortDrop(list: File[], accept: string, multiple: boolean) {
  const ok = list.filter((f) => accepts(f, accept));
  const bad = list.filter((f) => !accepts(f, accept));
  const note = bad.length ? `${bad.length === 1 ? `“${bad[0].name}” isn’t` : `${bad.length} files aren’t`} one of the ${acceptWords(accept)} this tool opens.` : undefined;
  return { ok: multiple ? ok : ok.slice(0, 1), note };
}

const PILE_POS = [
  'left-[6%] top-[20%] -rotate-12 group-hover:-translate-x-2 group-hover:-translate-y-1 group-hover:-rotate-[18deg] group-data-[over=true]:-translate-x-2 group-data-[over=true]:-rotate-[18deg]',
  'left-[27%] top-[5%] z-10 group-hover:-translate-y-2 group-data-[over=true]:-translate-y-2',
  'left-[47%] top-[20%] rotate-12 group-hover:translate-x-2 group-hover:-translate-y-1 group-hover:rotate-[18deg] group-data-[over=true]:translate-x-2 group-data-[over=true]:rotate-[18deg]',
];

/**
 * The empty state of a file tool: one calm surface that fills the workspace, with a pile of files that fans
 * out on hover. It registers with the page-level DropProvider, so a file dropped anywhere on the window lands here.
 * On touch screens it reads "Choose a file", and offers the camera where a photo makes sense.
 */
export function Dropzone({ onFiles, accept = 'application/pdf,.pdf', multiple = false, label, hint, compact }: {
  onFiles: (files: File[]) => void; accept?: string; multiple?: boolean; label?: string; hint?: string; compact?: boolean;
}) {
  const [over, setOver] = useState(false);
  const [note, setNote] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const ctx = useContext(DropContext);
  const latest = useRef({ onFiles, accept, multiple });
  latest.current = { onFiles, accept, multiple };
  const take = (list: File[]) => {
    const { ok, note: n } = sortDrop(list, latest.current.accept, latest.current.multiple);
    setNote(n);
    if (ok.length) { noteInputs(ok, latest.current.multiple); latest.current.onFiles(ok); }
  };
  const takeRef = useRef(take);
  takeRef.current = take;
  useEffect(() => ctx?.register({ take: (f) => takeRef.current(f), get accept() { return latest.current.accept; }, get multiple() { return latest.current.multiple; } }), [ctx]);

  const words = acceptWords(accept);
  const pdfOnly = words === 'PDF files';
  const images = /image/.test(accept);
  const audio = /audio/.test(accept);
  const kinds: [FileKind, string?][] = audio ? [['AUDIO', 'WAV'], ['AUDIO', 'MP3'], ['AUDIO', 'M4A']] : pdfOnly ? [['PDF'], ['PDF'], ['PDF']] : words === 'images' ? [['IMG', 'JPG'], ['IMG', 'PNG'], ['IMG', 'HEIC']] : [['DOC'], ['PDF'], ['XLS']];
  const noun = audio ? 'an audio file' : pdfOnly ? (multiple ? 'PDFs' : 'a PDF') : multiple ? 'files' : 'a file';
  const title = label ?? `Drop ${noun} anywhere on this page`;

  return (
    <div className={`relative flex w-full flex-col ${compact ? '' : 'min-h-[min(54dvh,560px)] flex-1 md:min-h-[min(62dvh,560px)]'}`}>
      <button
        type="button" onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); take([...e.dataTransfer.files]); }}
        data-over={over}
        className={`group relative grid w-full flex-1 place-items-center overflow-hidden rounded-[20px] bg-surface px-6 text-center transition-[background-color] duration-200 active:bg-surface-2 ${compact ? 'py-8' : 'py-14'}`}
      >
        <span>
          <span aria-hidden className={`relative mx-auto block ${compact ? 'mb-4 h-[76px] w-[84px]' : 'mb-6 h-[110px] w-[120px]'}`}>
            {kinds.map(([k, l], i) => (
              <span key={i} className={`absolute transition-transform duration-[450ms] ease-out ${PILE_POS[i]}`}>
                <FileIcon kind={k} label={l} className={compact ? 'h-[50px] w-[40px]' : 'h-[70px] w-[56px]'} />
              </span>
            ))}
          </span>
          <span className={`block font-medium tracking-[-0.03em] ${compact ? 'text-[19px]' : 'text-[clamp(21px,2.2vw,26px)]'}`}>
            <span className="pointer-coarse:hidden">{title}</span>
            <span className="hidden pointer-coarse:inline">{label ?? (multiple ? 'Choose files' : `Choose ${noun}`)}</span>
          </span>
          <span className="mx-auto mt-2 block max-w-[46ch] text-[14.5px] text-muted">
            <span className="pointer-coarse:hidden">or choose {multiple ? 'files' : 'one'} from your device. </span>{hint ?? 'Stays on this device, nothing is uploaded.'}
          </span>
          <span className="mt-5 inline-flex h-11 items-center rounded-full px-5 text-[15px] font-medium shadow-[inset_0_0_0_1px_var(--line-2)] transition-transform duration-200 ease-out group-active:scale-[0.97] pointer-coarse:h-12 pointer-coarse:bg-action pointer-coarse:px-6 pointer-coarse:text-action-ink pointer-coarse:shadow-none">
            {multiple ? 'Choose files' : 'Choose file'}
          </span>
        </span>
        <span aria-hidden className={`pointer-events-none absolute inset-2.5 grid place-items-center rounded-[14px] bg-[color-mix(in_oklab,var(--mint)_22%,var(--bg))] text-[clamp(22px,2.6vw,34px)] font-medium tracking-[-0.03em] shadow-[inset_0_0_0_2px_var(--mint-deep)] transition-[opacity,transform] duration-200 ease-out ${over ? 'scale-100 opacity-100' : 'scale-[0.985] opacity-0'}`}>
          Release to open
        </span>
      </button>
      {(images || (pdfOnly && !compact)) && (
        <button type="button" onClick={() => (images ? camera.current?.click() : navigate('/tools/scan-document'))}
          className="mt-3 hidden h-12 items-center justify-center gap-2 rounded-full text-[15px] font-medium shadow-[inset_0_0_0_1px_var(--line-2)] transition-transform active:scale-[0.97] pointer-coarse:inline-flex">
          <Camera className="size-4" />{images ? 'Scan with camera' : 'Scan paper with the camera'}
        </button>
      )}
      {pdfOnly && (
        <button type="button" onClick={() => void Promise.all(multiple ? [samplePdf(), samplePdf('sample-letter-2.pdf')] : [samplePdf()]).then(take, () => setNote('Could not make the sample. Reload the page and try again.'))}
          className="mx-auto mt-2 inline-flex h-10 items-center rounded-full px-4 text-[14px] text-muted transition-colors hover:text-fg active:scale-[0.97] pointer-coarse:h-11">
          {multiple ? 'Try with two sample PDFs' : 'Try with a sample PDF'}
        </button>
      )}
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={(e) => { take([...(e.target.files ?? [])]); e.target.value = ''; }} />
      {images && <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={(e) => { take([...(e.target.files ?? [])]); e.target.value = ''; }} />}
      <AnimatePresence>
        {note && (
          <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease }} role="alert"
            className="mt-3 text-center text-[14px] text-danger">{note}</motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * Page-level drop handling: dragging files anywhere over the window shows a full-viewport overlay naming
 * the destination, and the drop goes to the first Dropzone on the page (the one a reader meets first).
 * Without a Dropzone on screen it still stops the browser from navigating away to the dropped file.
 */
export function DropProvider({ name, children }: { name: string; children: ReactNode }) {
  const targets = useRef<DropTarget[]>([]);
  const [count, setCount] = useState(0);
  const [over, setOver] = useState<number>();
  const [note, setNote] = useState<string>();
  const ctx = useRef<DropCtx>({ register: (t) => { targets.current.push(t); setCount((c) => c + 1); return () => { targets.current = targets.current.filter((x) => x !== t); setCount((c) => c - 1); }; } });

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; depth++; if (targets.current.length) setOver(e.dataTransfer!.items.length || 1); };
    const leave = (e: DragEvent) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOver(undefined); };
    const overFn = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; setOver(undefined);
      const t = targets.current[0];
      if (!t) return;
      const files = [...e.dataTransfer!.files];
      setNote(sortDrop(files, t.accept, t.multiple).note);
      t.take(files);
    };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('dragover', overFn); window.removeEventListener('drop', drop); };
  }, []);
  // "Use again" from History: files waiting for this tool go to its first Dropzone
  useEffect(() => { const f = takePreload(); if (f) targets.current[0]?.take(f); }, [count]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(undefined), 4000); return () => clearTimeout(t); }, [note]);

  return (
    <DropContext.Provider value={ctx.current}>
      {children}
      {createPortal(
        <AnimatePresence>
          {over !== undefined && count > 0 && (
            <motion.div key="drop" aria-hidden className="pointer-events-none fixed inset-0 z-[70] bg-bg/70 p-3 backdrop-blur-[6px] sm:p-5"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} transition={{ duration: 0.2, ease }}>
              <motion.div className="grid size-full place-items-center rounded-[24px] bg-[color-mix(in_oklab,var(--mint)_22%,var(--bg))] px-6 text-center shadow-[inset_0_0_0_2px_var(--mint-deep)]"
                initial={{ scale: 0.985 }} animate={{ scale: 1 }} transition={{ duration: 0.3, ease }}>
                <span>
                  <span className="block text-[clamp(28px,4vw,48px)] leading-tight font-medium tracking-[-0.04em]">Release to open in {name}</span>
                  <span className="mt-3 block font-mono text-[13px] text-muted">{over > 1 ? `${over} files` : '1 file'} · stays on this device</span>
                </span>
              </motion.div>
            </motion.div>
          )}
          {note && (
            <motion.p key="note" role="alert" className="fixed bottom-[calc(24px+var(--safe-b))] left-1/2 z-[70] max-w-[90vw] -translate-x-1/2 rounded-full bg-raised px-4 py-2.5 text-[14px] text-danger shadow-[var(--soft),0_0_0_1px_var(--line)]"
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.2, ease }}>{note}</motion.p>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </DropContext.Provider>
  );
}

// ---------------------------------------------------------------- buttons

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'mint';
const BTN: Record<ButtonVariant, string> = {
  primary: 'bg-action text-action-ink',
  mint: 'bg-mint text-mint-ink',
  secondary: 'bg-transparent text-fg shadow-[inset_0_0_0_1px_var(--line-2)] hover:bg-surface active:bg-surface-2',
  ghost: 'bg-transparent text-muted hover:bg-surface hover:text-fg active:bg-surface-2',
};

/**
 * Pill button. `icon` sits in the trailing circle (the spec's button-in-button) on md primary/mint buttons,
 * and trails plainly elsewhere; leading icons go in children. Hover lifts a step, press scales to 0.97.
 */
export function Button({ children, onClick, disabled, busy, variant = 'primary', size = 'md', icon, className = '', type = 'button', title, ariaLabel }: {
  children?: ReactNode; onClick?: () => void; disabled?: boolean; busy?: boolean; variant?: ButtonVariant; size?: 'md' | 'sm';
  icon?: ReactNode; className?: string; type?: 'button' | 'submit'; title?: string; ariaLabel?: string;
}) {
  const sz = size === 'sm' ? 'h-[38px] gap-2 px-4 text-[14px] pointer-coarse:h-11' : 'h-12 gap-2.5 px-[22px] text-[15px]';
  const withK = !!icon && size === 'md' && (variant === 'primary' || variant === 'mint');
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy} title={title} aria-label={ariaLabel} aria-busy={busy || undefined}
      className={`group/btn inline-flex shrink-0 items-center justify-center rounded-full font-medium whitespace-nowrap transition-[transform,background-color,color,opacity] duration-[180ms] ease-out hover:-translate-y-px active:translate-y-0 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0 [&>svg]:size-4 ${sz} ${withK ? 'pr-2' : ''} ${BTN[variant]} ${className}`}>
      {busy && !withK && <Loader2 className="animate-spin" />}
      {children}
      {withK && (
        <span className="grid size-8 place-items-center rounded-full bg-[color-mix(in_oklab,currentColor_14%,transparent)] transition-transform duration-[250ms] ease-out group-hover/btn:translate-x-0.5 group-hover/btn:-translate-y-px [&_svg]:size-3.5">
          {busy ? <Loader2 className="animate-spin" /> : icon}
        </span>
      )}
      {icon && !withK && !busy && <span className="[&_svg]:size-4">{icon}</span>}
    </button>
  );
}

/** Round icon-only button for toolbars and rows. 44px on touch screens. */
export function IconButton({ label, onClick, children, disabled, active, className = '' }: { label: string; onClick?: () => void; children: ReactNode; disabled?: boolean; active?: boolean; className?: string }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} aria-pressed={active}
      className={`grid size-9 shrink-0 place-items-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.94] disabled:opacity-30 pointer-coarse:size-11 [&_svg]:size-4 ${active ? 'bg-fg text-bg' : 'text-muted hover:bg-surface hover:text-fg active:bg-surface-2'} ${className}`}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- fields

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="grid gap-2">
      <span className="text-[13px] text-muted">{label}</span>
      {children}
      {hint && <span className="text-[12.5px] leading-snug text-faint">{hint}</span>}
    </label>
  );
}

/** Label for a set of controls (a <label> would name only the first button inside). */
export function Group({ label, children, aside }: { label: string; children: ReactNode; aside?: ReactNode }) {
  const id = `g${useId().replace(/:/g, '')}`;
  return (
    <div role="group" aria-labelledby={id} className="grid gap-2">
      <span className="flex items-baseline justify-between gap-3 text-[13px] text-muted"><span id={id}>{label}</span>{aside}</span>
      {children}
    </div>
  );
}

/** Text field look: radius 10, raised surface, a hairline that tints on focus. No outline, no ring. */
export const inputCls = 'w-full rounded-[10px] bg-raised px-3.5 py-2.5 text-[15px] text-fg shadow-[inset_0_0_0_1px_var(--line)] outline-none transition-shadow duration-150 placeholder:text-faint hover:shadow-[inset_0_0_0_1px_var(--line-2)] focus:shadow-[inset_0_0_0_1px_var(--line-2)] disabled:opacity-50';

/** A grouped options card (radius 20). */

// ---------------------------------------------------------------- segmented

/** Single choice from a few short options. An ink pill slides to the chosen one; arrow keys move it. */
export function Segmented<T extends string | number>({ value, options, onChange, id, label, size = 'md' }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; id?: string; label?: string; size?: 'md' | 'sm';
}) {
  const auto = useId();
  const key = `seg-${id ?? auto}`;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = options.findIndex((o) => o.value === value);
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : (Math.max(0, idx) + d + options.length) % options.length;
    onChange(options[n].value); refs.current[n]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKey}
      className="relative inline-flex max-w-full self-start overflow-x-auto rounded-full bg-raised p-1 shadow-[inset_0_0_0_1px_var(--line)] no-scrollbar">
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button key={String(o.value)} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={on} tabIndex={on || (idx < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={`relative flex-1 shrink-0 rounded-full font-medium whitespace-nowrap transition-colors duration-200 ${size === 'sm' ? 'h-8 px-3 text-[13px]' : 'h-[34px] px-4 text-[14px]'} pointer-coarse:h-10 ${on ? 'text-action-ink' : 'text-muted hover:text-fg'}`}>
            {on && <motion.span layoutId={key} className="absolute inset-0 rounded-full bg-action" transition={{ type: 'spring', duration: 0.32, bounce: 0 }} />}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- slider, checkbox, switch

/** Thin slider with a white thumb and its value in mono on the right. A native range underneath: full keyboard support. */
export function Slider({ label, value, min, max, step = 1, onChange, format = String, disabled, className = '' }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => ReactNode; disabled?: boolean; className?: string;
}) {
  const id = useId();
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className={`grid gap-1.5 ${className}`}>
      <div className="flex items-baseline justify-between gap-3 text-[13px] text-muted">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="font-mono text-[12px] text-fg tabular-nums">{format(value)}</output>
      </div>
      <input id={id} type="range" className="ig-range" min={min} max={max} step={step} value={value} disabled={disabled}
        onChange={(e) => onChange(+e.target.value)} style={{ '--v': `${pct}%` } as CSSProperties} />
    </div>
  );
}

export function Checkbox({ checked, onChange, children, disabled, className = '' }: { checked: boolean; onChange: (v: boolean) => void; children?: ReactNode; disabled?: boolean; className?: string }) {
  return (
    <label className={`flex min-h-6 cursor-pointer items-center gap-3 text-[14.5px] leading-snug pointer-coarse:min-h-11 ${disabled ? 'cursor-not-allowed opacity-60' : ''} ${className}`}>
      <input type="checkbox" className="ig-check" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {children && <span className="min-w-0">{children}</span>}
    </label>
  );
}

/** On/off setting that takes effect at once. Mint when on. */
export function Switch({ checked, onChange, children, disabled, className = '' }: { checked: boolean; onChange: (v: boolean) => void; children?: ReactNode; disabled?: boolean; className?: string }) {
  return (
    <label className={`flex min-h-6 cursor-pointer items-center gap-3 text-[14.5px] leading-snug pointer-coarse:min-h-11 ${disabled ? 'cursor-not-allowed opacity-60' : ''} ${className}`}>
      <input type="checkbox" role="switch" className="ig-switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {children && <span className="min-w-0">{children}</span>}
    </label>
  );
}

// ---------------------------------------------------------------- select (custom listbox)

export interface SelectOption<T> { value: T; label: string; hint?: string; disabled?: boolean }

/**
 * Custom listbox replacing native <select>: a portal popover that flips above when there is no room below,
 * scales in from the trigger, a check on the chosen item, arrows / Home / End / PageUp / typeahead, Esc to close.
 */
export function Select<T extends string | number>({ value, options, onChange, label, placeholder = 'Choose…', disabled, className = '', size = 'md' }: {
  value: T | undefined; options: SelectOption<T>[]; onChange: (v: T) => void; label?: string; placeholder?: string; disabled?: boolean; className?: string; size?: 'md' | 'sm';
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const sel = options.findIndex((o) => o.value === value);
  const [active, setActive] = useState(Math.max(0, sel));
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number; up: boolean }>();
  const trig = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ s: '', t: 0 });

  const place = () => {
    const r = trig.current?.getBoundingClientRect();
    if (!r) return;
    const vh = window.innerHeight, vw = window.innerWidth;
    const want = Math.min(320, options.length * 42 + 12);
    const below = vh - r.bottom - 12, above = r.top - 12;
    const up = below < want && above > below;
    const width = Math.min(vw - 16, Math.max(r.width, 180));
    setPos({ left: Math.min(Math.max(8, r.left), vw - width - 8), width, top: up ? undefined : r.bottom + 6, bottom: up ? vh - r.top + 6 : undefined, maxH: Math.max(140, Math.min(320, up ? above : below)), up });
  };
  useLayoutEffect(() => {
    if (!open) return;
    place();
    const close = (e: PointerEvent) => { if (!trig.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true); document.addEventListener('pointerdown', close);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); document.removeEventListener('pointerdown', close); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) requestAnimationFrame(() => list.current?.focus({ preventScroll: true })); }, [open]);
  useEffect(() => { if (open) list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active, open]);

  const choose = (i: number) => { const o = options[i]; if (!o || o.disabled) return; onChange(o.value); setOpen(false); trig.current?.focus(); };
  const step = (from: number, d: number) => { let i = from; for (let k = 0; k < options.length; k++) { i = (i + d + options.length) % options.length; if (!options[i].disabled) return i; } return from; };
  const typeahead = (ch: string, from: number) => {
    const now = Date.now();
    typed.current = { s: now - typed.current.t > 600 ? ch : typed.current.s + ch, t: now };
    const q = typed.current.s.toLowerCase();
    // a repeated first letter cycles through matches; a longer prefix refines from the current item
    const start = q.length === 1 ? from + 1 : from;
    return [...options.keys()].map((k) => (start + k) % options.length).find((i) => !options[i].disabled && options[i].label.toLowerCase().startsWith(q));
  };
  const openAt = (i: number) => { setActive(i); setOpen(true); };

  const onTrigKey = (e: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openAt(sel < 0 ? 0 : sel); return; }
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { const i = typeahead(e.key, Math.max(0, sel)); if (i !== undefined) onChange(options[i].value); }
  };
  const onListKey = (e: KeyboardEvent) => {
    const k = e.key;
    if (k === 'ArrowDown') { e.preventDefault(); setActive((a) => step(a, 1)); }
    else if (k === 'ArrowUp') { e.preventDefault(); setActive((a) => step(a, -1)); }
    else if (k === 'Home') { e.preventDefault(); setActive(step(-1, 1)); }
    else if (k === 'End') { e.preventDefault(); setActive(step(options.length, -1)); }
    else if (k === 'PageDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 8)); }
    else if (k === 'PageUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 8)); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); choose(active); }
    else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); trig.current?.focus(); }
    else if (k === 'Tab') setOpen(false);
    else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { const i = typeahead(k, active); if (i !== undefined) setActive(i); }
  };

  return (
    <>
      <button ref={trig} type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${id}-list` : undefined} aria-label={label}
        onClick={() => (open ? setOpen(false) : openAt(Math.max(0, sel)))} onKeyDown={onTrigKey}
        className={`flex w-full items-center justify-between gap-2 rounded-[10px] bg-raised text-left text-fg shadow-[inset_0_0_0_1px_var(--line)] transition-shadow duration-150 hover:shadow-[inset_0_0_0_1px_var(--line-2)] disabled:opacity-50 ${size === 'sm' ? 'h-9 px-3 text-[14px]' : 'h-11 px-3.5 text-[15px]'} pointer-coarse:h-12 ${className}`}>
        <span className={`truncate ${sel < 0 ? 'text-faint' : ''}`}>{sel < 0 ? placeholder : options[sel].label}</span>
        <ChevronDown className={`size-4 shrink-0 text-muted transition-transform duration-[220ms] ease-out ${open ? 'rotate-180' : ''}`} />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.ul ref={list} id={`${id}-list`} role="listbox" tabIndex={-1} aria-label={label} aria-activedescendant={`${id}-o${active}`} onKeyDown={onListKey}
              initial={{ opacity: 0, scale: 0.96, y: pos.up ? 4 : -4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
              transition={{ duration: 0.18, ease }}
              style={{ position: 'fixed', left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH, transformOrigin: pos.up ? 'bottom center' : 'top center' }}
              className="z-[80] overflow-y-auto overscroll-contain rounded-[14px] bg-raised p-1.5 shadow-[0_0_0_1px_var(--line),0_24px_48px_-16px_#0000004d] outline-none">
              {options.map((o, i) => (
                <li key={String(o.value)} id={`${id}-o${i}`} data-i={i} role="option" aria-selected={i === sel} aria-disabled={o.disabled || undefined}
                  onPointerMove={() => !o.disabled && setActive(i)} onClick={() => choose(i)}
                  className={`flex min-h-[38px] cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-[14px] pointer-coarse:min-h-11 ${i === active ? 'bg-surface' : ''} ${o.disabled ? 'cursor-not-allowed opacity-40' : ''}`}>
                  <svg viewBox="0 0 14 14" className={`size-3.5 shrink-0 text-accent ${i === sel ? 'opacity-100' : 'opacity-0'}`} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="m2.5 7 3 3 6-6" /></svg>
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.hint && <small className="shrink-0 font-mono text-[11px] text-faint">{o.hint}</small>}
                </li>
              ))}
            </motion.ul>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

// ---------------------------------------------------------------- pages and results

/** Lazily rendered page thumbnail. */
export function Thumb({ doc, page, rotation = 0, width = 150 }: { doc: PDFDocumentProxy; page: number; rotation?: number; width?: number }) {
  const [url, setUrl] = useState<string>();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    const io = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const c = await renderPage(doc, page, { width });
      if (alive) setUrl(c.toDataURL('image/jpeg', 0.82));
    }, { rootMargin: '300px' });
    if (ref.current) io.observe(ref.current);
    return () => { alive = false; io.disconnect(); };
  }, [doc, page, width]);
  return (
    <div ref={ref} className="relative grid aspect-[3/4] place-items-center overflow-hidden rounded-[4px] bg-paper shadow-[0_1px_2px_#0000001a,0_12px_24px_-14px_#00000059]">
      {url
        ? <motion.img src={url} alt={`Page ${page}`} initial={{ opacity: 0 }} animate={{ opacity: 1, rotate: rotation, scale: Math.abs(rotation) % 180 === 90 ? 0.74 : 1 }} transition={{ type: 'spring', duration: 0.4, bounce: 0 }} className="max-h-full max-w-full object-contain" />
        : <span className="size-4 animate-pulse rounded-full bg-black/10" />}
      {url && width > 120 && <ZoomButton label={`Page ${page}`} load={async () => (await renderPage(doc, page, { width: 1800 })).toDataURL('image/jpeg', 0.9)} />}
    </div>
  );
}

/** Success card shown after a download is produced. */
export function Done({ show, title, detail, onAgain }: { show: boolean; title: string; detail?: ReactNode; onAgain: () => void }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} transition={{ duration: 0.4, ease }}
          className="mt-6 flex flex-wrap items-center gap-4 rounded-[20px] bg-mint-wash px-5 py-4" role="status">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-mint text-mint-ink">
            <svg viewBox="0 0 16 16" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <motion.path d="m3 8 3.5 3.5L13 5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.35, delay: 0.1, ease }} />
            </svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{title}</span>
            {detail && <span className="block truncate font-mono text-[12px] text-muted">{detail}</span>}
          </span>
          <Button variant="secondary" size="sm" onClick={onAgain}>Start over</Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ErrorNote({ error }: { error?: string }) {
  return (
    <AnimatePresence>
      {error && <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease }} role="alert" className="mt-3 text-[14px] text-danger">{error}</motion.p>}
    </AnimatePresence>
  );
}
