import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';

import { motion } from 'motion/react';
import {
  AlignCenterIcon, AlignLeftIcon, AlignRightIcon, BoldIcon, DownloadIcon, EraserIcon, HighlighterIcon, ImagePlusIcon,
  ItalicIcon, MousePointer2Icon, ScanTextIcon, Redo2Icon, RotateCcwIcon, SignatureIcon, StrikethroughIcon, Trash2Icon, TypeIcon,
  UnderlineIcon, Undo2Icon,
} from 'lucide-react';

import type { LoadedPdf } from '../components/pages';
import { Button, Group, Segmented, Thumb } from '../components/ui';
import { useInlinePdfEditor, type InlinePdfEditor, type InspectorPatch, type OverlayElement, type RunView } from '../hooks/useInlinePdfEditor';
import type { FontFamilyKind } from '../lib/pdfEdit';
import { svgPath } from '../lib/glyphEngine';
import { OPEN_FONTS, fontFileNames, fontUrl, type OpenFont } from '../lib/openFonts';
import { OverlayItemBox } from './OverlayItemBox';
import { SignatureModal } from './SignatureModal';

const TEXT_COLORS = [
  { label: 'Black', value: '#15171c' },
  { label: 'Blue', value: '#1d3fbf' },
  { label: 'Red', value: '#c4232f' },
] as const;

const HIGHLIGHT_COLORS = [
  { label: 'Yellow', value: '#ffdc1a' },
  { label: 'Green', value: '#6ee7b7' },
  { label: 'Blue', value: '#93c5fd' },
  { label: 'Pink', value: '#f9a8d4' },
] as const;

const FONT_FAMILIES: { label: string; value: FontFamilyKind }[] = [
  { label: 'Sans', value: 'sans-serif' },
  { label: 'Serif', value: 'serif' },
  { label: 'Mono', value: 'monospace' },
];

const fieldCls = 'w-full rounded-[10px] border border-line-strong bg-bg px-2.5 py-1.5 text-[13px] text-fg outline-none focus:border-accent';
const pillCls = (on: boolean) =>
  `inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] transition-colors disabled:opacity-40 ${
    on ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted hover:text-fg'
  }`;


// ---------- Scan Editor hand-off ----------

/** For text that isn't real text (scans, Type3/bitmap glyphs): open the Scan Editor, which clones glyphs from the rendered page. */
function openInScanEditor(pdf: LoadedPdf) {
  const w = window.open('/editor/?from=edit-pdf');
  if (!w) return;
  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== w || e.data?.type !== 'inkgraft:ready') return;
    window.removeEventListener('message', onMessage);
    w.postMessage({ type: 'inkgraft:file', name: pdf.file.name, bytes: pdf.bytes }, location.origin);
  };
  window.addEventListener('message', onMessage);
}

// ---------- Editor ----------

export function InPlaceEditor({
  pdf,
  onDone,
  onError,
}: {
  pdf: LoadedPdf;
  onDone: (detail: string) => void;
  onError: (message?: string) => void;
}) {
  const ed = useInlinePdfEditor(pdf, onDone, onError);
  const { handleKey } = ed;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => void handleKey(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleKey]);

  const ovl = ed.selectedOverlay;

  return (
    <div className="mt-4">
      <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/90 p-2.5 backdrop-blur-xl lg:top-2">
        <button type="button" aria-pressed={ed.tool === 'select'} onClick={() => ed.setTool('select')} className={pillCls(ed.tool === 'select')}>
          <MousePointer2Icon className="size-3.5" /> Select
        </button>
        <button type="button" aria-pressed={ed.tool === 'text'} onClick={() => ed.setTool('text')} className={pillCls(ed.tool === 'text')}>
          <TypeIcon className="size-3.5" /> Text
        </button>
        <button type="button" onClick={() => ed.addOverlay('white')} className={pillCls(false)}>
          <EraserIcon className="size-3.5" /> Cover (hides, doesn&rsquo;t remove)
        </button>
        <button type="button" onClick={() => ed.addOverlay('mark')} className={pillCls(false)}>
          <HighlighterIcon className="size-3.5" /> Highlight
        </button>
        <button type="button" onClick={() => ed.fileInputRef.current?.click()} className={pillCls(false)}>
          <ImagePlusIcon className="size-3.5" /> Image
        </button>
        <input ref={ed.fileInputRef} type="file" accept="image/*" hidden onChange={ed.handleImageUpload} />
        <button type="button" onClick={() => ed.setSigOpen(true)} className={pillCls(false)}>
          <SignatureIcon className="size-3.5" /> Signature
        </button>
        <button type="button" onClick={() => openInScanEditor(pdf)} title="For scanned or picture-only text: opens this PDF in the Scan Editor" className={pillCls(false)}>
          <ScanTextIcon className="size-3.5" /> Open in Scan Editor
        </button>

        <span className="ml-auto flex items-center gap-1.5">
          <button type="button" aria-label="Undo" disabled={!ed.canUndo} onClick={ed.undo} className={pillCls(false)}><Undo2Icon className="size-3.5" /></button>
          <button type="button" aria-label="Redo" disabled={!ed.canRedo} onClick={ed.redo} className={pillCls(false)}><Redo2Icon className="size-3.5" /></button>
          <Button busy={ed.busy} disabled={!ed.totalChanges} onClick={() => void ed.save()}>
            <DownloadIcon className="size-4" />
            <span>{ed.totalChanges > 0 ? `Save PDF (${ed.totalChanges})` : 'Save PDF'}</span>
          </Button>
        </span>
      </div>

      {ed.runs.length === 0 && !ed.loadingPage && (
        <p className="mt-3 text-[13px] text-amber-400">
          No editable text was found on page {ed.page} (it may be a scan or drawn as pictures). You can still add text, signatures, images, covers and highlights, or use Open in Scan Editor to rewrite it from the picture.
        </p>
      )}
      {ed.unsupportedOverlay.length > 0 && (
        <p className="mt-2 text-[13px] text-amber-400">
          The built-in PDF fonts can&rsquo;t draw {ed.unsupportedOverlay.slice(0, 4).join(' ')} in added text; they&rsquo;ll export as &ldquo;?&rdquo;.
        </p>
      )}

      <div className="mt-4 flex items-start gap-4">
        <nav aria-label="Pages" className="hidden max-h-[80vh] w-[126px] shrink-0 space-y-2 overflow-y-auto md:block">
          {Array.from({ length: ed.pageCount }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`Page ${n}`}
              aria-current={n === ed.page}
              onClick={() => ed.setPage(n)}
              className={`relative block rounded-lg border p-1 ${n === ed.page ? 'border-accent' : 'border-line'}`}
            >
              <Thumb doc={pdf.doc} page={n} width={110} />
              <span className="mt-0.5 block text-center text-[11px] text-muted">{n}{ed.editedPages.has(n) ? ' • edited' : ''}</span>
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1">
          <div
            ref={ed.boxRef}
            onPointerDown={ed.canvasPointerDown}
            className={`relative overflow-hidden rounded-lg bg-white shadow-[0_20px_60px_-25px_rgb(0_0_0/0.6)] select-none ${ed.tool === 'text' ? 'cursor-text' : ''}`}
          >
            {ed.pageUrl ? (
              <img src={ed.pageUrl} data-page="1" alt={`Page ${ed.page}`} className="block w-full" draggable={false} />
            ) : (
              <div className="aspect-[3/4]" />
            )}

            {ed.runs.map((run) =>
              ed.editing?.id === run.id ? (
                <InlineText key={run.id} ed={ed} run={run} />
              ) : (
                <RunBox key={run.id} ed={ed} run={run} />
              ),
            )}

            {ed.overlays.map((o) => (
              <OverlayItemBox
                key={o.id}
                overlay={o}
                scalePxPerPt={ed.scale}
                selected={ed.selection.overlays.includes(o.id)}
                containerRef={ed.boxRef}
                onDragStart={ed.remember}
                onSelect={() => ed.selectOverlay(o.id)}
                onChange={(p) => ed.updateOverlay(o.id, p)}
              />
            ))}
          </div>
        </div>

        <aside className="hidden w-[250px] shrink-0 lg:block" aria-label="Inspector">
          {ovl ? (
            <OverlayInspector overlay={ovl} onRemember={ed.remember} onUpdate={(p) => ed.updateOverlay(ovl.id, p)} onRemove={() => ed.removeOverlay(ovl.id)} />
          ) : ed.inspector ? (
            <TextInspector ed={ed} />
          ) : (
            <p className="rounded-2xl border border-line bg-surface p-3.5 text-[13px] text-muted">
              Click any text on the page to rewrite it, or drag it to move it. Enter saves a line, Esc cancels.
            </p>
          )}
        </aside>
      </div>

      <SignatureModal open={ed.sigOpen} onClose={() => ed.setSigOpen(false)} onInsert={ed.insertSignature} />
      {ed.consent && <ConsentDialog ed={ed} />}
    </div>
  );
}

// ---------- Canvas ----------

const runStyle = (ed: InlinePdfEditor, run: RunView) => ({
  left: run.x * ed.scale,
  top: (run.y - run.ascent) * ed.scale,
  width: run.width * ed.scale,
  height: (run.ascent - run.descent) * ed.scale,
  transform: `rotate(${run.angle}deg)`,
  transformOrigin: `0 ${run.ascent * ed.scale}px`,
});

function RunBox({ ed, run }: { ed: InlinePdfEditor; run: RunView }) {
  const badge = run.tier && run.tier !== 'native' ? run.tierLabel ?? run.tier : undefined;
  return (
    <div
      role="button"
      aria-label={`Text: ${run.text}`}
      onPointerDown={(e) => ed.runPointerDown(e, run.id)}
      style={{ ...runStyle(ed, run), touchAction: run.selected ? 'none' : undefined }}
      className={`absolute cursor-text ${run.selected ? 'outline-1 outline-accent' : 'hover:outline-1 hover:outline-accent/50'}`}
    >
      {badge && (
        <span className="pointer-events-none absolute -top-4 left-0 rounded bg-accent px-1 text-[10px] whitespace-nowrap text-white">{badge}</span>
      )}
      {run.selected && (
        <span
          aria-hidden
          onPointerDown={(e) => ed.handlePointerDown(e, run.id)}
          className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-sm border-2 border-white bg-accent"
        />
      )}
    </div>
  );
}

/** The line being typed: an uncontrolled contentEditable in the PDF's own font (pdf.js attached it as a FontFace). */
function InlineText({ ed, run }: { ed: InlinePdfEditor; run: RunView }) {
  const ref = useRef<HTMLSpanElement>(null);
  const finished = useRef(false);
  const { editing, commitEdit, cancelEdit, setDraft } = ed;

  const font = useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = `${run.size * ed.scale}px ${run.cssFamily}`;
    const m = ctx.measureText('Hg');
    return {
      asc: m.fontBoundingBoxAscent ?? run.ascent * ed.scale,
      desc: m.fontBoundingBoxDescent ?? -run.descent * ed.scale,
    };
  }, [run.size, run.cssFamily, run.ascent, run.descent, ed.scale]);

  useLayoutEffect(() => {
    const el = ref.current!;
    el.textContent = run.text;
    el.focus();
    const c = editing?.caret;
    let range: Range | undefined;
    if (c) {
      const pos = document.caretPositionFromPoint?.(c.x, c.y);
      if (pos && el.contains(pos.offsetNode)) {
        range = document.createRange();
        range.setStart(pos.offsetNode, pos.offset);
      } else {
        const r = document.caretRangeFromPoint?.(c.x, c.y);
        if (r && el.contains(r.startContainer)) range = r;
      }
    }
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    // mount only: React must never touch the typed children afterwards
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = (commit: boolean) => {
    if (finished.current) return;
    finished.current = true;
    if (commit) commitEdit(ref.current?.textContent ?? undefined);
    else cancelEdit();
  };

  return (
    <span
      ref={ref}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      role="textbox"
      aria-label="Edit text"
      onPointerDown={(e) => e.stopPropagation()}
      onInput={(e) => setDraft(e.currentTarget.textContent ?? '')}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      }}
      style={{
        position: 'absolute',
        left: run.x * ed.scale,
        top: run.y * ed.scale - font.asc,
        minWidth: run.width * ed.scale,
        lineHeight: `${font.asc + font.desc}px`,
        fontFamily: run.cssFamily,
        fontSize: run.size * ed.scale,
        color: run.color,
        opacity: run.opacity,
        letterSpacing: run.letterSpacing * ed.scale,
        whiteSpace: 'pre',
        transform: `rotate(${run.angle}deg)`,
        transformOrigin: `0 ${font.asc}px`,
        outline: '1px solid var(--accent, #4f46e5)',
        caretColor: run.color,
      }}
    />
  );
}

// ---------- Inspectors ----------

function NumField({ label, value, step = 1, min, max, scale = 1, onFocus, onChange }: {
  label: string; value?: number; step?: number; min?: number; max?: number; scale?: number;
  onFocus: () => void; onChange: (v: number) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-2 text-[12.5px] text-muted">
      <span>{label}</span>
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        placeholder={value === undefined ? 'mixed' : undefined}
        value={value === undefined ? '' : Math.round(value * scale * 100) / 100}
        onFocus={onFocus}
        onChange={(e) => e.target.value !== '' && Number.isFinite(Number(e.target.value)) && onChange(Number(e.target.value) / scale)}
        className={`${fieldCls} w-[88px]`}
      />
    </label>
  );
}

function TextInspector({ ed }: { ed: InlinePdfEditor }) {
  const v = ed.inspector!;
  const [query, setQuery] = useState('');
  const set = (patch: InspectorPatch) => ed.setInspector(patch);
  const live = (patch: InspectorPatch) => ed.setInspector(patch, false);
  const fonts = OPEN_FONTS.filter((f) => f.family.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (key: 'bold' | 'italic' | 'underline' | 'strike', label: string, icon: ReactNode) => (
    <button type="button" aria-label={label} aria-pressed={!!v[key]} onClick={() => set({ [key]: !v[key] })} className={pillCls(!!v[key])}>{icon}</button>
  );

  return (
    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="space-y-3 rounded-2xl border border-line bg-surface p-3.5">
      <div>
        <div className="truncate text-[13px] font-medium" title={v.fontName}>{v.fontName ?? 'Mixed fonts'}</div>
        <div className="text-[12px] text-muted">{v.fontNote}</div>
      </div>

      <Group label="Font">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search open fonts" aria-label="Search open fonts" className={fieldCls} />
        <div className="mt-1.5 max-h-36 space-y-0.5 overflow-y-auto" role="listbox" aria-label="Open fonts">
          <button type="button" role="option" aria-selected={!v.pickedFamily} onClick={() => set({ family: null })} className={`${pillCls(!v.pickedFamily)} w-full rounded-[10px]`}>Original</button>
          {fonts.map((f) => (
            <button key={f.slug} type="button" role="option" aria-selected={v.pickedFamily === f.family} onClick={() => set({ family: f.family })} className={`${pillCls(v.pickedFamily === f.family)} w-full justify-between rounded-[10px]`}>
              <span>{f.family}</span>
              <span className="text-[10.5px] text-faint">{f.category} · {f.licence}</span>
            </button>
          ))}
        </div>
      </Group>

      <div className="flex gap-1">
        {toggle('bold', 'Bold', <BoldIcon className="size-3.5" />)}
        {toggle('italic', 'Italic', <ItalicIcon className="size-3.5" />)}
        {toggle('underline', 'Underline', <UnderlineIcon className="size-3.5" />)}
        {toggle('strike', 'Strikethrough', <StrikethroughIcon className="size-3.5" />)}
      </div>

      <NumField label="Size" value={v.size} min={1} step={0.5} onFocus={ed.remember} onChange={(size) => live({ size })} />
      <label className="flex items-center justify-between gap-2 text-[12.5px] text-muted">
        <span>Colour</span>
        <input type="color" value={v.color ?? '#000000'} onFocus={ed.remember} onChange={(e) => live({ color: e.target.value })} className="h-7 w-[88px] rounded-[10px] border border-line-strong bg-bg" />
      </label>
      <NumField label="Opacity %" value={v.opacity} min={0} max={100} scale={100} onFocus={ed.remember} onChange={(opacity) => live({ opacity: Math.min(1, Math.max(0, opacity)) })} />
      <label className="flex items-center justify-between gap-2 text-[12.5px] text-muted">
        <span>Line height</span>
        <input disabled placeholder="single line" aria-label="Line height" className={`${fieldCls} w-[88px] opacity-50`} />
      </label>
      <NumField label="Letter spacing" value={v.letterSpacing} step={0.1} onFocus={ed.remember} onChange={(letterSpacing) => live({ letterSpacing })} />

      <div className="flex gap-1" role="group" aria-label="Align">
        {([['left', AlignLeftIcon], ['center', AlignCenterIcon], ['right', AlignRightIcon]] as const).map(([a, Icon]) => (
          <button key={a} type="button" aria-label={`Align ${a}`} aria-pressed={v.align === a} onClick={() => set({ align: a })} className={pillCls(v.align === a)}><Icon className="size-3.5" /></button>
        ))}
      </div>

      <NumField label="X" value={v.x} step={0.5} onFocus={ed.remember} onChange={(x) => live({ x })} />
      <NumField label="Y" value={v.y} step={0.5} onFocus={ed.remember} onChange={(y) => live({ y })} />

      <div className="flex gap-2">
        <Button variant="ghost" onClick={ed.deleteSelection}><Trash2Icon className="size-4" /><span>Delete text</span></Button>
        <Button variant="ghost" onClick={() => ed.resetRuns(ed.selection.runs)}><RotateCcwIcon className="size-4" /><span>Reset</span></Button>
      </div>
    </motion.div>
  );
}


function OverlayInspector(props: {
  overlay: OverlayElement;
  onRemember: () => void;
  onUpdate: (patch: Partial<OverlayElement>) => void;
  onRemove: () => void;
}) {
  const { overlay, onRemember, onUpdate, onRemove } = props;

  const handleToggleBold = () => onUpdate({ bold: !overlay.bold });
  const handleToggleItalic = () => onUpdate({ italic: !overlay.italic });
  const handleSizeChange = (event: ChangeEvent<HTMLInputElement>) =>
    onUpdate({ size: Math.max(6, Number(event.target.value) || 14) });
  const handleTextInput = (event: ChangeEvent<HTMLTextAreaElement>) => onUpdate({ text: event.target.value });
  const imageHint = overlay.isSignature
    ? 'Signature — drag to place, corner handle to resize'
    : 'Image — drag to place, corner handle to resize';

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-3.5"
    >
      {overlay.kind === 'text' && (
        <>
          <textarea
            value={overlay.text ?? ''}
            onFocus={onRemember}
            onChange={handleTextInput}
            rows={2}
            aria-label="Added text"
            className="min-w-[220px] flex-1 rounded-xl border border-line-strong bg-bg px-3 py-2 text-[14px] outline-none focus:border-accent"
          />

          <Group label="Font">
            <Segmented
              id="overlay-font"
              value={overlay.fontFamily ?? 'sans-serif'}
              onChange={(fontFamily) => onUpdate({ fontFamily })}
              options={FONT_FAMILIES}
            />
          </Group>

          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            <span>Size</span>

            <input
              type="number"
              min={6}
              max={72}
              value={overlay.size ?? 14}
              onChange={handleSizeChange}
              className="w-16 rounded-lg border border-line-strong bg-bg px-2 py-1 text-fg"
            />
          </label>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Bold"
              aria-pressed={!!overlay.bold}
              onClick={handleToggleBold}
              className={`rounded-lg border p-2 transition-colors ${
                overlay.bold ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'
              }`}
            >
              <BoldIcon className="size-4" />
            </button>

            <button
              type="button"
              aria-label="Italic"
              aria-pressed={!!overlay.italic}
              onClick={handleToggleItalic}
              className={`rounded-lg border p-2 transition-colors ${
                overlay.italic ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'
              }`}
            >
              <ItalicIcon className="size-4" />
            </button>
          </div>

          <Group label="Colour">
            <Segmented
              id="overlay-color"
              value={overlay.color ?? '#15171c'}
              onChange={(color) => onUpdate({ color })}
              options={TEXT_COLORS.slice(0, 3).map((colorOpt) => ({ value: colorOpt.value, label: colorOpt.label }))}
            />
          </Group>
        </>
      )}

      {overlay.kind === 'mark' && (
        <Group label="Highlight colour">
          <Segmented
            id="highlight-color"
            value={overlay.color ?? '#ffdc1a'}
            onChange={(color) => onUpdate({ color })}
            options={HIGHLIGHT_COLORS.map((colorOpt) => ({ value: colorOpt.value, label: colorOpt.label }))}
          />
        </Group>
      )}

      {overlay.kind === 'image' && <span className="text-[13px] text-muted">{imageHint}</span>}

      {overlay.kind === 'white' && (
        <span className="text-[13px] text-muted">Cover box: hides the area in view and print, but the content underneath stays in the file. To really remove text, click it and delete it.</span>
      )}

      <Button variant="ghost" className="ml-auto" onClick={onRemove}>
        <Trash2Icon className="size-4" />
        <span>Remove</span>
      </Button>
    </motion.div>
  );
}

// ---------- Font consent ----------

/** The new text drawn from the look-alike's glyph outlines (original outlines where the PDF has them). */
function LookalikePreview({ text, glyph }: { text: string; glyph: (ch: string) => { cmds: unknown[]; adv: number } | null }) {
  let x = 0;
  const paths: ReactNode[] = [];
  for (const [i, ch] of [...text].entries()) {
    const o = glyph(ch);
    const adv = o?.adv ?? 500;
    if (o) paths.push(<path key={i} d={svgPath(o as Parameters<typeof svgPath>[0], x)} />);
    x += adv;
  }
  return (
    <svg viewBox={`0 -900 ${Math.max(x, 1)} 1200`} className="h-9 max-w-full" fill="currentColor" role="img" aria-label="Look-alike preview">{paths}</svg>
  );
}

function FontOption({ font, text, match, covers, onPick }: { font: OpenFont; text: string; match: number; covers: boolean; onPick: () => void }) {
  const family = `ig-${font.slug}`;
  useEffect(() => {
    if (document.fonts.check(`16px "${family}"`) && [...document.fonts].some((f) => f.family === family)) return;
    const face = new FontFace(family, `url(${fontUrl(fontFileNames(font, 'regular')[0])})`);
    void face.load().then((f) => document.fonts.add(f)).catch(() => undefined);
  }, [font, family]);
  return (
    <button type="button" disabled={!covers} onClick={onPick} className="flex w-full items-center justify-between gap-3 rounded-[10px] border border-line px-3 py-2 text-left hover:border-accent disabled:opacity-40">
      <span className="min-w-0">
        <span className="block truncate text-[18px]" style={{ fontFamily: `"${family}", sans-serif` }}>{text}</span>
        <span className="text-[11.5px] text-muted">{font.family} · {font.licence} · {font.category}{covers ? '' : ' · missing characters'}</span>
      </span>
      <span className="shrink-0 text-[12px] text-muted">{match}%</span>
    </button>
  );
}

function ConsentDialog({ ed }: { ed: InlinePdfEditor }) {
  const c = ed.consent!;
  const [applyAll, setApplyAll] = useState(false);
  const [picking, setPicking] = useState(false);
  const plan = c.plan;
  const resolve = (choice: Parameters<typeof ed.resolveConsent>[0]) => ed.resolveConsent(choice, applyAll);
  const pick = () => { setPicking(true); void ed.loadRanking(); };

  return (
    <div role="dialog" aria-modal="true" aria-label="Font choice" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-[520px] space-y-4 overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-2xl">
        <h2 className="text-[16px] font-semibold">{c.model.displayName} isn&rsquo;t fully in this PDF</h2>
        <p className="text-[13.5px] leading-relaxed text-muted">
          A PDF only carries the letters it already used. This one doesn&rsquo;t have {c.missing.map((m) => `“${m}”`).join(' ')}, so it can&rsquo;t be typed in {c.model.displayName} as it is.
          Pick how to draw {c.missing.length > 1 ? 'them' : 'it'}; the rest of the line keeps its own font.
        </p>

        {!picking ? (
          <div className="space-y-2">
            {plan?.tier === 'lookalike' && plan.lookalike && (
              <button type="button" onClick={() => resolve({ kind: 'lookalike' })} className="w-full rounded-[10px] border border-accent bg-accent/10 p-3 text-left">
                <span className="block text-[14px] font-medium">Create a look-alike font <span className="text-[12px] font-normal text-muted">(recommended, {plan.match}% match)</span></span>
                <span className="mt-1 block text-[12.5px] text-muted">Keeps every original letter and adds the missing ones in a matching style. It will look very close but may not be identical.</span>
                <span className="mt-2 flex items-center gap-3">
                  <span className="text-[20px]" style={{ fontFamily: c.cssFamily }}>{c.original}</span>
                  <span className="text-fg"><LookalikePreview text={c.text} glyph={plan.lookalike.glyph} /></span>
                </span>
              </button>
            )}
            {plan?.tier === 'metric' && (
              <button type="button" onClick={() => resolve({ kind: 'open', family: plan.font.family })} className="w-full rounded-[10px] border border-accent bg-accent/10 p-3 text-left">
                <span className="block text-[14px] font-medium">Use {plan.font.family} (same character widths)</span>
                <span className="mt-1 block text-[12.5px] text-muted">The text around it stays where it is.</span>
              </button>
            )}
            <button type="button" onClick={pick} className="w-full rounded-[10px] border border-line p-3 text-left text-[14px] font-medium hover:border-accent">Pick an open font</button>
          </div>
        ) : (
          <div className="max-h-[320px] space-y-1.5 overflow-y-auto">
            {!c.ranked && <p className="text-[13px] text-muted">Comparing fonts&hellip;</p>}
            {c.ranked?.map((r) => (
              <FontOption key={r.font.slug} font={r.font} text={c.text} match={r.match} covers={r.covers} onPick={() => resolve({ kind: 'open', family: r.font.family })} />
            ))}
          </div>
        )}

        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={applyAll} onChange={(e) => setApplyAll(e.target.checked)} />
          <span>Use this choice for every edit in {c.model.displayName}</span>
        </label>

        <div className="flex justify-end gap-2">
          {picking && <Button variant="ghost" onClick={() => setPicking(false)}><span>Back</span></Button>}
          <Button variant="ghost" onClick={() => ed.resolveConsent(null, false)}><span>Cancel</span></Button>
        </div>
      </div>
    </div>
  );
}
