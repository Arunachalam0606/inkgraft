import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  AlignCenterIcon, AlignLeftIcon, AlignRightIcon, BoldIcon, ChevronLeftIcon, ChevronRightIcon, EraserIcon, HighlighterIcon, ImagePlusIcon, ItalicIcon,
  KeyboardIcon, MinusIcon, MoreHorizontalIcon, MousePointer2Icon, PlusIcon, Redo2Icon, RotateCcwIcon, ScanTextIcon,
  SignatureIcon, StrikethroughIcon, Trash2Icon, TypeIcon, UnderlineIcon, Undo2Icon,
} from 'lucide-react';

import { CanvasViewport, clampZoom } from '../components/editor/CanvasViewport';
import { ContextMenu, type MenuItem } from '../components/editor/ContextMenu';
import { EditorShell } from '../components/editor/EditorShell';
import { InspectorInput, InspectorNote, InspectorRow, InspectorSection } from '../components/editor/Inspector';
import { PageRail } from '../components/editor/PageRail';
import { PhoneActions, ToolBar, type EditorTool } from '../components/editor/ToolBar';
import { TransformBox } from '../components/TransformBox';
import { useEditorShortcuts } from '../components/editor/useEditorShortcuts';
import type { LoadedPdf } from '../components/pages';
import { Button, Checkbox, IconButton, Segmented, Switch } from '../components/ui';
import { useCompact, type Detent } from '../components/Sheet';
import { useInlinePdfEditor, type InlinePdfEditor, type ImageView, type InspectorPatch, type OverlayElement, type RoomStatus, type RunView } from '../hooks/useInlinePdfEditor';
import type { FontFamilyKind } from '../lib/pdfEdit';
import { svgPath } from '../lib/glyphEngine';
import { rotate } from '../lib/transform';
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

/** Layout width of the page in CSS px (phones use the width they have, so 100% fits); the viewport's zoom is a transform on top, so the hook's scale never changes with zoom. */
const PAGE_W = 820;

const fieldCls = 'h-9 w-full rounded-[10px] bg-surface-2 px-3 text-[13.5px] text-fg outline-none placeholder:text-faint pointer-coarse:h-11';
const rowBtn = (on: boolean) =>
  `inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] transition-colors pointer-coarse:h-11 ${on ? 'bg-fg text-bg' : 'bg-surface-2 text-muted hover:text-fg'}`;

const TOOLS: EditorTool[] = [
  { id: 'select', label: 'Select', icon: MousePointer2Icon, shortcut: 'V', short: 'Select' },
  { id: 'text', label: 'Text', icon: TypeIcon, shortcut: 'T', short: 'Text' },
  { id: 'cover', label: 'Cover (hides, does not remove)', icon: EraserIcon, shortcut: 'R', short: 'Cover' },
  { id: 'highlight', label: 'Highlight', icon: HighlighterIcon, short: 'Highlight' },
  { id: 'image', label: 'Image', icon: ImagePlusIcon, short: 'Image' },
  { id: 'signature', label: 'Signature', icon: SignatureIcon, short: 'Sign' },
  { id: 'undo', label: 'Undo', icon: Undo2Icon, shortcut: '⌘Z' },
  { id: 'redo', label: 'Redo', icon: Redo2Icon, shortcut: '⇧⌘Z' },
];

// ---------- Scan Editor hand-off ----------

/** For text that isn't real text (scans, Type3/bitmap glyphs): open the Scan Editor, which clones glyphs from the rendered page. */
function openInScanEditor(pdf: LoadedPdf) {
  const w = window.open('/editor/?from=edit-pdf');
  if (!w) return;
  // Give up if the popup closes or never answers, so the listener does not linger.
  const stop = () => { window.removeEventListener('message', onMessage); clearInterval(poll); clearTimeout(timer); };
  const poll = setInterval(() => { if (w.closed) stop(); }, 1000);
  const timer = setTimeout(stop, 30_000);
  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== w || e.data?.type !== 'inkgraft:ready') return;
    stop();
    w.postMessage({ type: 'inkgraft:file', name: pdf.file.name, bytes: pdf.bytes }, location.origin);
  };
  window.addEventListener('message', onMessage);
}

// ---------- Editor ----------

type Pending = { kind: 'delete' | 'font'; id: string };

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
  const { handleKey, consent, sigOpen } = ed;
  const compact = useCompact();
  const [detent, setDetent] = useState<Detent>('closed');
  const [pending, setPending] = useState<Pending>();
  const [zoom, setZoom] = useState(1);
  const host = useRef<HTMLDivElement>(null);
  const [hostW, setHostW] = useState(0);
  useLayoutEffect(() => {
    const el = host.current!;
    setHostW(el.clientWidth);
    const ro = new ResizeObserver(() => setHostW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pageW = compact && hostW ? hostW : PAGE_W;

  // the phone sheet is there only while something is selected
  const selKey = [...ed.selection.runs, ...ed.selection.overlays, ...ed.selection.images].join();
  useEffect(() => setDetent(selKey ? 'peek' : 'closed'), [selKey]);

  // Keys the shell hook doesn't own (select all, Enter to type, Esc) stay with the engine's handler; the rest
  // come from useEditorShortcuts, so nothing is bound twice. Neither fires while typing or while a dialog is open.
  const ownKeys = (e: KeyboardEvent) => e.key === 'Escape' || e.key === 'Enter' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.closest('button, a, [role="option"], [role="menuitem"]')) return;
      if (ownKeys(e)) void handleKey(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleKey]);
  useEditorShortcuts({
    onTool: (k) => (k === 'r' ? ed.addOverlay('white') : ed.setTool(k === 'v' ? 'select' : 'text')),
    onUndo: ed.undo, onRedo: ed.redo, onDelete: ed.deleteSelection, onNudge: ed.nudge,
  }, !consent && !sigOpen);

  // context-menu actions that act on the selection run once the new selection has rendered
  useEffect(() => {
    if (!pending || ed.selection.runs[0] !== pending.id) return;
    setPending(undefined);
    if (pending.kind === 'delete') ed.deleteSelection();
    else {
      setDetent('half');
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-font-search]')?.focus());
    }
  }, [pending, ed]);

  const act = (id: string) => {
    if (id === 'select') ed.setTool('select');
    else if (id === 'text') ed.setTool('text');
    else if (id === 'cover') ed.addOverlay('white');
    else if (id === 'highlight') ed.addOverlay('mark');
    else if (id === 'image') ed.fileInputRef.current?.click();
    else if (id === 'signature') ed.setSigOpen(true);
    else if (id === 'undo') ed.undo();
    else if (id === 'redo') ed.redo();
  };
  const tools = TOOLS.map((t) => ({ ...t, disabled: (t.id === 'undo' && !ed.canUndo) || (t.id === 'redo' && !ed.canRedo) }));

  const v = ed.inspector;
  const bump = (d: number) => v?.size !== undefined && ed.setInspector({ size: Math.max(1, v.size + d) });
  const pic = ed.selection.images[0];
  const phoneActions = pic ? [
    { id: 'delete-picture', label: 'Delete picture', icon: Trash2Icon, onClick: () => ed.deleteImages([pic]) },
    { id: 'reset-picture', label: 'Reset picture', icon: RotateCcwIcon, onClick: () => ed.resetImages([pic]) },
  ] : v && ed.selection.runs.length ? [
    { id: 'keyboard', label: 'Type', icon: KeyboardIcon, onClick: () => ed.beginEdit(ed.selection.runs[0]) },
    { id: 'bold', label: 'Bold', icon: BoldIcon, on: !!v.bold, onClick: () => ed.setInspector({ bold: !v.bold }) },
    { id: 'smaller', label: 'Smaller', icon: MinusIcon, onClick: () => bump(-1) },
    { id: 'larger', label: 'Larger', icon: PlusIcon, onClick: () => bump(1) },
    { id: 'underline', label: 'Underline', icon: UnderlineIcon, on: !!v.underline, onClick: () => ed.setInspector({ underline: !v.underline }) },
    { id: 'more', label: 'More', icon: MoreHorizontalIcon, onClick: () => setDetent('half') },
  ] : undefined;

  const iconAction = (id: string) => ({ disabled: !(id === 'undo' ? ed.canUndo : ed.canRedo), onClick: () => act(id) });
  const controls = (
    <div className="mt-1 flex items-center gap-1 pt-1 shadow-[0_-1px_0_var(--line)]">
      <IconButton label="Undo" {...iconAction('undo')}><Undo2Icon /></IconButton>
      <IconButton label="Redo" {...iconAction('redo')}><Redo2Icon /></IconButton>
      <span className="flex-1" />
      <IconButton label="Zoom out" onClick={() => setZoom(clampZoom(zoom / 1.2))}><MinusIcon /></IconButton>
      <span className="w-12 text-center font-mono text-[12px] text-muted tabular-nums" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <IconButton label="Zoom in" onClick={() => setZoom(clampZoom(zoom * 1.2))}><PlusIcon /></IconButton>
    </div>
  );
  const pageRail = <PageRail doc={pdf.doc} count={ed.pageCount} current={ed.page} onSelect={ed.setPage} edited={ed.editedPages} horizontal={compact} />;
  const rail = compact ? (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex items-center justify-center gap-2">
        <IconButton label="Previous page" disabled={ed.page <= 1} onClick={() => ed.setPage(ed.page - 1)}><ChevronLeftIcon /></IconButton>
        <span className="min-w-16 text-center font-mono text-[12px] text-muted tabular-nums" aria-live="polite">{ed.page} / {ed.pageCount}</span>
        <IconButton label="Next page" disabled={ed.page >= ed.pageCount} onClick={() => ed.setPage(ed.page + 1)}><ChevronRightIcon /></IconButton>
      </div>
      {ed.pageCount > 1 && pageRail}
    </div>
  ) : pageRail;

  const menuFor = (e: React.MouseEvent): MenuItem[] => {
    if ((e.nativeEvent as PointerEvent).pointerType === 'touch') return [];
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-run],[data-overlay],[data-image]');
    if (el?.dataset.image) {
      const id = el.dataset.image;
      ed.selectImage(id);
      return [
        { id: 'reset', label: 'Reset', onSelect: () => ed.resetImages([id]) },
        // not deleteSelection: the new selection has not rendered yet
        { id: 'delete', label: 'Delete', hint: '⌫', danger: true, onSelect: () => ed.deleteImages([id]) },
      ];
    }
    if (el?.dataset.run) {
      const id = el.dataset.run;
      ed.selectRun(id);
      return [
        { id: 'edit', label: 'Edit text', hint: 'Enter', onSelect: () => ed.beginEdit(id) },
        { id: 'font', label: 'Change font', onSelect: () => setPending({ kind: 'font', id }) },
        { id: 'reset', label: 'Reset', onSelect: () => ed.resetRuns([id]) },
        { id: 'delete', label: 'Delete', hint: '⌫', danger: true, onSelect: () => setPending({ kind: 'delete', id }) },
      ];
    }
    if (el?.dataset.overlay) {
      const id = Number(el.dataset.overlay);
      ed.selectOverlay(id);
      return [{ id: 'delete', label: 'Delete', hint: '⌫', danger: true, onSelect: () => ed.removeOverlay(id) }];
    }
    return [];
  };

  const ovl = ed.selectedOverlay;
  const extras = (
    <>
      {ed.runs.length === 0 && !ed.loadingPage && (
        <InspectorNote tone="warn">No editable text on page {ed.page}. It may be a scan or drawn as pictures. You can still add text, images, covers and highlights.</InspectorNote>
      )}
      {ed.unsupportedOverlay.length > 0 && (
        <InspectorNote tone="warn">The built-in PDF fonts can&rsquo;t draw {ed.unsupportedOverlay.slice(0, 4).join(' ')} in added text; they&rsquo;ll export as &ldquo;?&rdquo;.</InspectorNote>
      )}
      <InspectorSection title="Scanned text">
        <p className="text-[12.5px] leading-snug text-muted">For scans or picture-only text, rewrite it from the picture in the Scan Editor.</p>
        <Button variant="secondary" size="sm" onClick={() => openInScanEditor(pdf)} icon={<ScanTextIcon />}>Open in Scan Editor</Button>
      </InspectorSection>
    </>
  );
  const inspector = (
    <>
      {pic ? (
        <>
          <InspectorNote>Picture in the PDF. Drag to move, corners to resize, knob to rotate. It is moved in the file, not copied.</InspectorNote>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => ed.deleteImages([pic])} icon={<Trash2Icon />}>Delete picture</Button>
            <Button variant="secondary" size="sm" onClick={() => ed.resetImages([pic])} icon={<RotateCcwIcon />}>Reset</Button>
          </div>
        </>
      ) : ovl ? (
        <OverlayInspector overlay={ovl} room={ed.roomStatus(ovl.id)} rotated={ed.pageRotated} onRemember={ed.remember} onUpdate={(p) => ed.updateOverlay(ovl.id, p)} onRemove={() => ed.removeOverlay(ovl.id)} />
      ) : v ? (
        <TextInspector ed={ed} />
      ) : (
        <InspectorSection>
          <p className="text-[13px] leading-relaxed text-muted">Click any text on the page to rewrite it, or drag it to move it. Click a picture to move, resize or rotate it. Enter saves a line, Esc cancels.</p>
        </InspectorSection>
      )}
      {extras}
    </>
  );

  return (
    <div ref={host} className="mt-4 max-md:mt-3">
      <EditorShell
        tabs={[{ id: 'file', name: pdf.file.name }]} activeTab="file" onTab={() => undefined}
        onExport={() => void ed.save()} exportBusy={ed.busy} exportDisabled={!ed.totalChanges}
        exportLabel={ed.totalChanges > 0 ? `Save PDF · ${ed.totalChanges}` : 'Save PDF'}
        status={compact ? `${ed.totalChanges} edit${ed.totalChanges === 1 ? '' : 's'} · not uploaded` : ed.totalChanges > 0 ? 'Edited · not uploaded' : 'Nothing changed yet'}
        rail={rail}
        inspector={<div className="grid content-start gap-4">{inspector}</div>} inspectorTitle={pic ? 'Picture' : v ? 'Text' : ovl ? 'Object' : 'Properties'} detent={detent} onDetent={(d) => { setDetent(d === 'full' ? 'half' : d); if (d === 'closed') ed.clearSelection(); }}
        below={selKey ? undefined : <div className="grid gap-4">{extras}</div>}
        sheetHeader={phoneActions && <PhoneActions actions={phoneActions} />}
        toolbar={<ToolBar tools={compact ? tools.slice(0, 6) : tools} active={ed.tool} onSelect={act} controls={controls} />}
        canvas={(
          <CanvasViewport contentWidth={pageW} flow={compact} zoom={compact ? zoom : undefined} onZoom={compact ? setZoom : undefined}>
            <ContextMenu items={menuFor} className="w-fit">
              <div
                ref={ed.boxRef}
                onPointerDownCapture={ed.canvasPointerDown}
                onClick={ed.canvasClick}
                style={{ width: pageW }}
                className={`relative overflow-hidden rounded-[4px] bg-white shadow-[0_20px_60px_-25px_rgb(0_0_0/0.6)] select-none ${ed.tool === 'text' ? 'cursor-text' : ''}`}
              >
                {ed.pageUrl ? (
                  <img src={ed.pageUrl} data-page="1" alt={`Page ${ed.page}`} className="block w-full [-webkit-touch-callout:none]" draggable={false} />
                ) : (
                  <div className="aspect-[3/4]" />
                )}

                {ed.images.map((img) => <ImageBox key={img.id} ed={ed} image={img} />)}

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
                    onDragStart={ed.remember}
                    onSelect={() => ed.selectOverlay(o.id)}
                    onChange={(p) => ed.updateOverlay(o.id, p)}
                  />
                ))}
              </div>
            </ContextMenu>
          </CanvasViewport>
        )}
      />
      <input ref={ed.fileInputRef} type="file" accept="image/*" hidden onChange={ed.handleImageUpload} />
      <SignatureModal open={ed.sigOpen} onClose={() => ed.setSigOpen(false)} onInsert={ed.insertSignature} />
      {ed.consent && <ConsentDialog ed={ed} />}
    </div>
  );
}

// ---------- Canvas ----------

/** A selected run's box about its centre: the PDF can move and scale a line, not rotate or stretch it. */
function runFrame(ed: InlinePdfEditor, run: RunView) {
  const width = run.width * ed.scale, height = (run.ascent - run.descent) * ed.scale;
  const c = rotate(width / 2, (-(run.ascent + run.descent) / 2) * ed.scale, run.angle);
  return { left: run.x * ed.scale + c.x - width / 2, top: run.y * ed.scale + c.y - height / 2, width, height };
}

/** A picture already in the page. Aspect is kept: a finger on a corner must not squash a photo. */
function ImageBox({ ed, image }: { ed: InlinePdfEditor; image: ImageView }) {
  const { box } = image, k = ed.scale;
  return (
    <TransformBox
      selected={image.selected}
      rot={box.rot}
      rotatable
      uniform
      data-image={image.id}
      role="button"
      aria-label="Picture in the PDF"
      // touch selects on tap (click), so a swipe that starts here only scrolls
      onPointerDown={(e) => e.pointerType !== 'touch' && ed.selectImage(image.id)}
      onClick={() => ed.selectImage(image.id)}
      onStart={ed.remember}
      onChange={(b) => ed.setImageBox(image.id, { cx: b.cx / k, cy: b.cy / k, w: b.w / k, h: b.h / k, rot: b.rot })}
      style={{ left: (box.cx - box.w / 2) * k, top: (box.cy - box.h / 2) * k, width: box.w * k, height: box.h * k }}
      className={image.selected ? '' : 'hover:outline-1 hover:outline-accent/50'}
    />
  );
}

function RunBox({ ed, run }: { ed: InlinePdfEditor; run: RunView }) {
  const drag = useRef<ReturnType<InlinePdfEditor['startRunTransform']>>(undefined);
  const badge = run.tier && run.tier !== 'native' ? run.tierLabel ?? run.tier : undefined;
  return (
    <TransformBox
      selected={run.selected}
      rot={run.angle}
      uniform
      edges
      role="button"
      tabIndex={undefined}
      onKeyDown={() => undefined}
      data-run={run.id}
      aria-label={`Text: ${run.text}`}
      onPointerDown={(e) => e.button === 0 && ed.runPointerDown(e, run.id)}
      onStart={() => { drag.current = ed.startRunTransform(run.id); }}
      onChange={(box, info) => drag.current?.(box, info)}
      style={{ ...runFrame(ed, run), touchAction: run.selected ? 'none' : undefined }}
      className={`cursor-text ${run.selected ? '' : 'hover:outline-1 hover:outline-accent/50'}`}
    >
      {badge && (
        <span className="pointer-events-none absolute -top-4 left-0 rounded bg-mint px-1 text-[10px] whitespace-nowrap text-mint-ink">{badge}</span>
      )}
    </TransformBox>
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
      className="cursor-text select-text"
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
        // a fallback face has no weight or slant of its own; the PDF's face (quoted name) already carries them
        fontWeight: run.cssFamily.startsWith('"') ? undefined : run.bold ? 700 : 400,
        fontStyle: !run.cssFamily.startsWith('"') && run.italic ? 'italic' : undefined,
        fontSize: run.size * ed.scale,
        color: run.color,
        opacity: run.opacity,
        letterSpacing: run.letterSpacing * ed.scale,
        whiteSpace: 'pre',
        transform: `rotate(${run.angle}deg)`,
        transformOrigin: `0 ${font.asc}px`,
        outline: '1px solid var(--accent)',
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
    <InspectorRow label={label}>
      <InspectorInput
        label={label} type="number" step={step} min={min} max={max}
        placeholder={value === undefined ? 'mixed' : undefined}
        value={value === undefined ? '' : Math.round(value * scale * 100) / 100}
        onFocus={onFocus}
        onChange={(e) => e.target.value !== '' && Number.isFinite(Number(e.target.value)) && onChange(Number(e.target.value) / scale)}
      />
    </InspectorRow>
  );
}

function TextInspector({ ed }: { ed: InlinePdfEditor }) {
  const v = ed.inspector!;
  const [query, setQuery] = useState('');
  const set = (patch: InspectorPatch) => ed.setInspector(patch);
  const live = (patch: InspectorPatch) => ed.setInspector(patch, false);
  const fonts = OPEN_FONTS.filter((f) => f.family.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (key: 'bold' | 'italic' | 'underline' | 'strike', label: string, icon: ReactNode) => (
    <button type="button" aria-label={label} title={label} aria-pressed={!!v[key]} onClick={() => set({ [key]: !v[key] })} className={`${rowBtn(!!v[key])} flex-1`}>{icon}</button>
  );

  return (
    <>
      <InspectorSection>
        <div>
          <div className="truncate text-[13px] font-medium" title={v.fontName}>{v.fontName ?? 'Mixed fonts'}</div>
          <div className="mt-0.5 text-[12px] text-muted">{v.fontNote}</div>
        </div>
      </InspectorSection>

      <InspectorSection title="Font">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search open fonts" aria-label="Search open fonts" data-font-search dir="auto" className={fieldCls} />
        <div className="grid max-h-40 gap-0.5 overflow-y-auto" role="listbox" aria-label="Open fonts">
          <button type="button" role="option" aria-selected={!v.pickedFamily} onClick={() => set({ family: null })} className={`flex h-9 items-center rounded-[10px] px-3 text-left text-[13px] pointer-coarse:h-11 ${!v.pickedFamily ? 'bg-fg text-bg' : 'hover:bg-surface-2'}`}>Original</button>
          {fonts.map((f) => (
            <button key={f.slug} type="button" role="option" aria-selected={v.pickedFamily === f.family} onClick={() => set({ family: f.family })} className={`flex h-9 items-center justify-between gap-2 rounded-[10px] px-3 text-left text-[13px] pointer-coarse:h-11 ${v.pickedFamily === f.family ? 'bg-fg text-bg' : 'hover:bg-surface-2'}`}>
              <span className="truncate">{f.family}</span>
              <span className="shrink-0 font-mono text-[10.5px] opacity-60">{f.category} · {f.licence}</span>
            </button>
          ))}
        </div>
      </InspectorSection>

      <InspectorSection title="Style">
        <div className="flex gap-1" role="group" aria-label="Style">
          {toggle('bold', 'Bold', <BoldIcon className="size-4" />)}
          {toggle('italic', 'Italic', <ItalicIcon className="size-4" />)}
          {toggle('underline', 'Underline', <UnderlineIcon className="size-4" />)}
          {toggle('strike', 'Strikethrough', <StrikethroughIcon className="size-4" />)}
        </div>
        <div className="flex gap-1" role="group" aria-label="Align">
          {([['left', AlignLeftIcon], ['center', AlignCenterIcon], ['right', AlignRightIcon]] as const).map(([a, Icon]) => (
            <button key={a} type="button" aria-label={`Align ${a}`} title={`Align ${a}`} aria-pressed={v.align === a} onClick={() => set({ align: a })} className={`${rowBtn(v.align === a)} flex-1`}><Icon className="size-4" /></button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <NumField label="Size" value={v.size} min={1} step={0.5} onFocus={ed.remember} onChange={(size) => live({ size })} />
          <InspectorRow label="Colour">
            <input type="color" aria-label="Colour" value={v.color ?? '#000000'} onFocus={ed.remember} onChange={(e) => live({ color: e.target.value })} className="h-9 w-full rounded-[10px] bg-surface-2 p-1 pointer-coarse:h-11" />
          </InspectorRow>
          <NumField label="Opacity %" value={v.opacity} min={0} max={100} scale={100} onFocus={ed.remember} onChange={(opacity) => live({ opacity: Math.min(1, Math.max(0, opacity)) })} />
          <NumField label="Letter spacing" value={v.letterSpacing} step={0.1} onFocus={ed.remember} onChange={(letterSpacing) => live({ letterSpacing })} />
        </div>
        <InspectorRow label="Line height"><InspectorInput label="Line height" disabled placeholder="single line" className="opacity-50" /></InspectorRow>
      </InspectorSection>

      <InspectorSection title="Position">
        <div className="grid grid-cols-2 gap-2">
          <NumField label="X" value={v.x} step={0.5} onFocus={ed.remember} onChange={(x) => live({ x })} />
          <NumField label="Y" value={v.y} step={0.5} onFocus={ed.remember} onChange={(y) => live({ y })} />
        </div>
      </InspectorSection>

      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={ed.deleteSelection} icon={<Trash2Icon />}>Delete text</Button>
        <Button variant="secondary" size="sm" onClick={() => ed.resetRuns(ed.selection.runs)} icon={<RotateCcwIcon />}>Reset</Button>
      </div>
    </>
  );
}

function OverlayInspector(props: {
  overlay: OverlayElement;
  room?: RoomStatus;
  rotated: boolean;
  onRemember: () => void;
  onUpdate: (patch: Partial<OverlayElement>) => void;
  onRemove: () => void;
}) {
  const { overlay, room, rotated, onRemember, onUpdate, onRemove } = props;
  const toggle = (key: 'bold' | 'italic', label: string, icon: ReactNode) => (
    <button type="button" aria-label={label} title={label} aria-pressed={!!overlay[key]} onClick={() => onUpdate({ [key]: !overlay[key] })} className={`${rowBtn(!!overlay[key])} flex-1`}>{icon}</button>
  );
  const imageHint = overlay.isSignature
    ? 'Signature. Drag to place, handles to stretch (Shift keeps the proportions), knob to rotate.'
    : 'Image. Drag to place, handles to stretch (Shift keeps the proportions), knob to rotate.';

  return (
    <>
      {overlay.kind === 'text' && (
        <>
          <InspectorSection>
            <InspectorRow label="Added text">
              <textarea
                dir="auto" aria-label="Added text" rows={3} value={overlay.text ?? ''} onFocus={onRemember}
                onChange={(e) => onUpdate({ text: e.target.value })}
                className="w-full resize-none rounded-[10px] bg-surface-2 px-3 py-2 text-[13.5px] text-fg outline-none"
              />
            </InspectorRow>
          </InspectorSection>
          <InspectorSection title="Style">
            <Segmented size="sm" id="overlay-font" label="Font" value={overlay.fontFamily ?? 'sans-serif'} onChange={(fontFamily) => onUpdate({ fontFamily })} options={FONT_FAMILIES} />
            <div className="flex gap-1">
              {toggle('bold', 'Bold', <BoldIcon className="size-4" />)}
              {toggle('italic', 'Italic', <ItalicIcon className="size-4" />)}
            </div>
            <NumField label="Size" value={overlay.size ?? 14} min={6} max={72} onFocus={onRemember} onChange={(size) => onUpdate({ size: Math.max(6, size || 14) })} />
            <Segmented size="sm" id="overlay-color" label="Colour" value={overlay.color ?? '#15171c'} onChange={(color) => onUpdate({ color })} options={TEXT_COLORS.map((c) => ({ value: c.value, label: c.label }))} />
          </InspectorSection>
        </>
      )}

      {overlay.kind === 'mark' && (
        <InspectorSection title="Highlight">
          <Segmented size="sm" id="highlight-color" label="Colour" value={overlay.color ?? '#ffdc1a'} onChange={(color) => onUpdate({ color })} options={HIGHLIGHT_COLORS.map((c) => ({ value: c.value, label: c.label }))} />
        </InspectorSection>
      )}

      {overlay.kind === 'image' && (
        <>
          <InspectorNote>{imageHint}</InspectorNote>
          <InspectorSection>
            <Switch checked={!!overlay.makeRoom} disabled={rotated} onChange={(makeRoom) => { onRemember(); onUpdate({ makeRoom }); }}>Make room</Switch>
          </InspectorSection>
          <div aria-live="polite" className="space-y-2 empty:hidden">
            {rotated && <InspectorNote tone="warn">Make room isn&rsquo;t available on rotated pages.</InspectorNote>}
            {overlay.makeRoom && room && ('refused' in room ? (
              <InspectorNote tone="warn">Not enough room below: <span className="font-mono">{room.refused}</span> line{room.refused === 1 ? '' : 's'} would leave the page. Text left as is.</InspectorNote>
            ) : (
              <>
                <InspectorNote>
                  <span className="font-mono">{room.moved ? `${room.moved} line${room.moved === 1 ? '' : 's'} moved down ${room.pt} pt` : 'No text needed to move'}</span>
                </InspectorNote>
                {room.warn && <InspectorNote tone="warn">Lines, borders or pictures below stay where they are. Check the page.</InspectorNote>}
              </>
            ))}
          </div>
        </>
      )}

      {overlay.kind === 'white' && (
        <InspectorNote tone="warn">Cover box: hides the area in view and print, but the content underneath stays in the file. To really remove text, click it and delete it.</InspectorNote>
      )}

      <Button variant="secondary" size="sm" onClick={onRemove} icon={<Trash2Icon />}>Remove</Button>
    </>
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
    <button type="button" disabled={!covers} onClick={onPick} className="flex w-full items-center justify-between gap-3 rounded-[14px] bg-surface px-3.5 py-2.5 text-left transition-colors hover:bg-surface-2 disabled:opacity-40">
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
  const suggested = plan?.tier === 'metric' || plan?.tier === 'open' ? plan.font : undefined;
  const resolve = (choice: Parameters<typeof ed.resolveConsent>[0]) => ed.resolveConsent(choice, applyAll);
  const pick = () => { setPicking(true); void ed.loadRanking(); };

  return (
    <div role="dialog" aria-modal="true" aria-label="Font choice" className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-[520px] space-y-4 overflow-y-auto rounded-[20px] bg-raised p-6 shadow-[0_0_0_1px_var(--line),0_24px_64px_-16px_#00000066]">
        <h2 className="text-[18px] font-medium tracking-[-0.02em]">{c.model.displayName} isn&rsquo;t fully in this PDF</h2>
        <p className="text-[13.5px] leading-relaxed text-muted">
          A PDF only carries the letters it already used. This one doesn&rsquo;t have {c.missing.map((m) => `“${m}”`).join(' ')}, so it can&rsquo;t be typed in {c.model.displayName} as it is.
          {plan?.tier !== 'none' && <>Pick how to draw {c.missing.length > 1 ? 'them' : 'it'}; the rest of the line keeps its own font.</>}
        </p>

        {!picking ? (
          <div className="space-y-2">
            {plan?.tier === 'lookalike' && plan.lookalike && (
              <button type="button" onClick={() => resolve({ kind: 'lookalike' })} className="w-full rounded-[14px] bg-mint-wash p-3.5 text-left shadow-[inset_0_0_0_1px_var(--accent)]">
                <span className="block text-[14px] font-medium">Create a look-alike font <span className="text-[12px] font-normal text-muted">(recommended, {plan.match}% match)</span></span>
                <span className="mt-1 block text-[12.5px] text-muted">Keeps every original letter and adds the missing ones in a matching style. It will look very close but may not be identical.</span>
                <span className="mt-2 flex items-center gap-3">
                  <span className="text-[20px]" style={{ fontFamily: c.cssFamily }}>{c.original}</span>
                  <span className="text-fg"><LookalikePreview text={c.text} glyph={plan.lookalike.glyph} /></span>
                </span>
              </button>
            )}
            {suggested && (
              <button type="button" onClick={() => resolve({ kind: 'open', family: suggested.family })} className="w-full rounded-[14px] bg-mint-wash p-3.5 text-left shadow-[inset_0_0_0_1px_var(--accent)]">
                <span className="block text-[14px] font-medium">Use {suggested.family}{plan?.tier === 'metric' ? ' (same character widths)' : ' (draws what you typed)'}</span>
                <span className="mt-1 block text-[12.5px] text-muted">{plan?.tier === 'metric' ? 'The text around it stays where it is.' : 'Only the characters this PDF lacks are drawn with it; the rest of the line keeps its own font.'}</span>
              </button>
            )}
            {plan?.tier === 'none' ? (
              <p className="rounded-[14px] bg-surface p-3.5 text-[13.5px] leading-relaxed text-muted">
                None of the fonts built into this tool can draw every character you typed, so this edit can&rsquo;t be added to the PDF. Remove the unsupported characters (supported: Latin, Greek, Cyrillic, Vietnamese and Tamil) and try again.
              </p>
            ) : (
              <button type="button" onClick={pick} className="w-full rounded-[14px] bg-surface p-3.5 text-left text-[14px] font-medium transition-colors hover:bg-surface-2">Pick an open font</button>
            )}
          </div>
        ) : (
          <div className="max-h-[320px] space-y-1.5 overflow-y-auto">
            {!c.ranked && <p className="text-[13px] text-muted">Comparing fonts&hellip;</p>}
            {c.ranked?.map((r) => (
              <FontOption key={r.font.slug} font={r.font} text={c.text} match={r.match} covers={r.covers} onPick={() => resolve({ kind: 'open', family: r.font.family })} />
            ))}
          </div>
        )}

        {plan?.tier !== 'none' && (
          <Checkbox checked={applyAll} onChange={setApplyAll}>
            Use this choice for every edit in {c.model.displayName}
          </Checkbox>
        )}

        <div className="flex justify-end gap-2">
          {picking && <Button variant="secondary" size="sm" onClick={() => setPicking(false)}>Back</Button>}
          <Button variant="secondary" size="sm" onClick={() => ed.resolveConsent(null, false)}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}
