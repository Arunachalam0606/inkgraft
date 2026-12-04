import type { KeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';

import type { OverlayElement } from '../hooks/useInlinePdfEditor';
import type { FontFamilyKind } from '../lib/pdfEdit';

const CSS_FONT_STACK: Record<FontFamilyKind, string> = {
  'sans-serif': 'Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  monospace: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

export function OverlayItemBox(props: {
  overlay: OverlayElement;
  scalePxPerPt: number;
  selected: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  onSelect: () => void;
  /** called once when a drag starts (record an undo step) */
  onDragStart: () => void;
  onChange: (patch: Partial<OverlayElement>) => void;
}) {
  const { overlay, scalePxPerPt, selected, containerRef, onSelect, onDragStart, onChange } = props;

  const startDrag = (event: ReactPointerEvent<HTMLElement>, mode: 'move' | 'size') => {
    event.stopPropagation();
    event.preventDefault();
    onSelect();
    onDragStart();

    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const snap = { ...overlay };

    const onMoveWindow = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / rect.width;
      const dy = (moveEvent.clientY - startY) / rect.height;
      if (mode === 'move') {
        onChange({
          fx: Math.min(1 - snap.fw, Math.max(0, snap.fx + dx)),
          fy: Math.min(1 - snap.fh, Math.max(0, snap.fy + dy)),
        });
        return;
      }

      onChange({
        fw: Math.max(0.02, Math.min(1 - snap.fx, snap.fw + dx)),
        fh: Math.max(0.012, Math.min(1 - snap.fy, snap.fh + dy)),
      });
    };

    const onUpWindow = () => {
      window.removeEventListener('pointermove', onMoveWindow);
      window.removeEventListener('pointerup', onUpWindow);
    };

    window.addEventListener('pointermove', onMoveWindow);
    window.addEventListener('pointerup', onUpWindow);
  };

  const handleMovePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => startDrag(event, 'move');
  const handleSizePointerDown = (event: ReactPointerEvent<HTMLSpanElement>) => startDrag(event, 'size');

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const stepMap: Record<string, [number, number]> = {
      ArrowLeft: [-0.005, 0],
      ArrowRight: [0.005, 0],
      ArrowUp: [0, -0.005],
      ArrowDown: [0, 0.005],
    };
    const delta = stepMap[event.key];
    if (!delta) return;

    event.preventDefault();
    event.stopPropagation(); // the editor's window-level nudge must not move it twice
    onChange({
      fx: Math.min(1 - overlay.fw, Math.max(0, overlay.fx + delta[0])),
      fy: Math.min(1 - overlay.fh, Math.max(0, overlay.fy + delta[1])),
    });
  };

  const style = {
    left: `${overlay.fx * 100}%`,
    top: `${overlay.fy * 100}%`,
    width: `${overlay.fw * 100}%`,
    height: `${overlay.fh * 100}%`,
  };

  return (
    <div
      tabIndex={0}
      data-overlay={overlay.id}
      aria-label={`${overlay.kind} overlay`}
      onPointerDown={handleMovePointerDown}
      onKeyDown={handleKeyDown}
      style={style}
      className={`absolute cursor-move touch-none ${
        selected ? 'outline-2 outline-accent' : 'outline-1 outline-dashed outline-accent/45 hover:outline-accent/80'
      }`}
    >
      {overlay.kind === 'white' && <span className="block size-full bg-white" />}

      {overlay.kind === 'mark' && (
        <span
          className="block size-full mix-blend-multiply"
          style={{ backgroundColor: overlay.color ?? '#ffdc1a', opacity: 0.42 }}
        />
      )}

      {overlay.kind === 'image' && overlay.img && (
        <img src={overlay.img.url} alt="" className="pointer-events-none size-full object-fill" draggable={false} />
      )}

      {overlay.kind === 'text' && (
        <span
          className="block size-full overflow-hidden whitespace-pre leading-[1.2]"
          style={{
            fontFamily: CSS_FONT_STACK[overlay.fontFamily ?? 'sans-serif'],
            fontSize: (overlay.size ?? 14) * scalePxPerPt,
            color: overlay.color ?? '#15171c',
            fontWeight: overlay.bold ? 700 : 400,
            fontStyle: overlay.italic ? 'italic' : 'normal',
          }}
        >
          {overlay.text}
        </span>
      )}

      {selected && (
        <span
          aria-hidden
          onPointerDown={handleSizePointerDown}
          className="absolute -right-1.5 -bottom-1.5 size-3.5 cursor-nwse-resize rounded-sm border-2 border-white bg-accent"
        />
      )}
    </div>
  );
}
