import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { fromLocale, language, searchLanguages, type Language } from '../lib/lang';
import { inputCls } from './ui';

export interface LangOption { value: string; label: string }

/**
 * Searchable language list (type "tam", "தமி" or "espanol"). `extra` options (e.g. "Same as the document", "Auto-detect")
 * come first; the browser's own language is offered right after them. Shared by Chat, Summarizer, Translate and Audio.
 */
export function LangPicker({ value, onChange, extra = [], filter, label = 'Language' }: {
  value: string; onChange: (code: string) => void; extra?: LangOption[]; filter?: (l: Language) => boolean; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const browser = typeof navigator === 'undefined' ? undefined : fromLocale(navigator.language);
  const list = searchLanguages(q).filter((l) => !filter || filter(l));
  const options: LangOption[] = [
    ...(q ? [] : extra),
    ...(q || !browser || (filter && !filter(browser)) ? [] : [{ value: browser.code, label: `Browser language · ${browser.name}` }]),
    ...list.map((l) => ({ value: l.code, label: l.native === l.name ? l.name : `${l.name} · ${l.native}` })),
  ];
  const current = extra.find((o) => o.value === value)?.label ?? language(value)?.name ?? value;

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const pick = (v: string) => { onChange(v); setOpen(false); setQ(''); };
  return (
    <div ref={box} className="relative inline-block">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current}`} onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-2 rounded-xl border border-line-strong bg-bg px-3.5 py-2 text-[14px] hover:bg-surface-2">
        {current}<ChevronDown className="size-4 text-muted" />
      </button>
      {open && (
        <div className="absolute z-20 mt-2 w-72 rounded-xl border border-line-strong bg-surface p-2 shadow-lg">
          <input autoFocus className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search languages…" aria-label="Search languages" aria-controls={id}
            onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); if (e.key === 'Enter' && options[0]) pick(options[0].value); }} />
          <ul id={id} role="listbox" aria-label={label} className="mt-2 max-h-64 overflow-auto">
            {options.map((o) => (
              <li key={o.value} role="option" aria-selected={o.value === value}>
                <button type="button" onClick={() => pick(o.value)} className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-[13.5px] hover:bg-surface-2">
                  {o.label}{o.value === value && <Check className="size-4 text-accent" />}
                </button>
              </li>
            ))}
            {!options.length && <li className="px-3 py-2 text-[13px] text-muted">No language matches “{q}”.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
