import { useRef, type KeyboardEvent } from 'react';

import { TransformBox } from '../components/TransformBox';
import { toFractions } from '../lib/transform';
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
  onSelect: () => void;
  /** called once when a drag starts (record an undo step) */
  onDragStart: () => void;
  onChange: (patch: Partial<OverlayElement>) => void;
}) {
  const { overlay, scalePxPerPt, selected, onSelect, onDragStart, onChange } = props;
  // covers and highlights stay upright; text scales evenly (its size follows the box)
  const flat = overlay.kind === 'white' || overlay.kind === 'mark';


  const from = useRef({ size: 14, fw: 1 });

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
    <TransformBox
      selected={selected}
      rot={overlay.rot}
      rotatable={!flat}
      uniform={overlay.kind === 'text'}
      data-overlay={overlay.id}
      aria-label={`${overlay.kind} overlay`}
      // touch selects on tap (click), so a swipe that starts here only scrolls
      onPointerDown={(e) => e.pointerType !== 'touch' && onSelect()}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
      onStart={() => { from.current = { size: overlay.size ?? 14, fw: overlay.fw }; onDragStart(); }}
      onChange={(box, { kind, stage }) => onChange({
        ...toFractions(box, stage),
        rot: box.rot,
        ...(kind === 'size' && overlay.kind === 'text' ? { size: Math.round((from.current.size * box.w * 100) / (from.current.fw * stage.w)) / 100 } : {}),
      })}
      style={style}
      className={selected ? '' : 'outline-1 outline-dashed outline-accent/45 hover:outline-accent/80'}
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

    </TransformBox>
  );
}
