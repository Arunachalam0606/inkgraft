import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { EraserIcon, PlusIcon, XIcon } from 'lucide-react';

import { Button, Segmented, inputCls } from '../components/ui';
import { renderTypedSignature, trimCanvasToPng, type SignatureResult } from '../hooks/useEditPdfLogic';

const SIGNATURE_INKS = [
  { label: 'Black', value: '#111318' },
  { label: 'Blue', value: '#1d3fbf' },
] as const;

export function SignatureModal({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (sig: SignatureResult) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokeRef = useRef<{ x: number; y: number; mx: number; my: number } | null>(null);

  const defaultMode: 'draw' | 'type' = 'draw';
  const defaultInk = SIGNATURE_INKS[0].value;
  const defaultEmpty = true;

  const [mode, setMode] = useState<'draw' | 'type'>(defaultMode);
  const [ink, setInk] = useState<string>(defaultInk);
  const [typedName, setTypedName] = useState('');
  const [emptyPad, setEmptyPad] = useState(defaultEmpty);
  const [sig, setSig] = useState<SignatureResult | null>(null);

  const clearPad = () => {
    const canvas = canvasRef.current;
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    setEmptyPad(true);
    setSig((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const toPadPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * 2,
      y: (event.clientY - rect.top) * 2,
    };
  };

  const handlePadDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(event.pointerId);
    const point = toPadPoint(event);
    strokeRef.current = { ...point, mx: point.x, my: point.y };
  };

  const handlePadMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const last = strokeRef.current;
    const canvas = canvasRef.current;
    if (!last || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const point = toPadPoint(event);
    const mx = (last.x + point.x) / 2;
    const my = (last.y + point.y) / 2;
    ctx.strokeStyle = ink;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, 6 - Math.hypot(point.x - last.x, point.y - last.y) / 12);
    ctx.beginPath();
    ctx.moveTo(last.mx, last.my);
    ctx.quadraticCurveTo(last.x, last.y, mx, my);
    ctx.stroke();
    strokeRef.current = { ...point, mx, my };
    if (emptyPad) setEmptyPad(false);
  };

  const handlePadUp = () => {
    if (!strokeRef.current || !canvasRef.current) return;
    strokeRef.current = null;
    void trimCanvasToPng(canvasRef.current).then((result) => {
      setSig((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return result;
      });
    });
  };

  const handleNameChange = (event: ChangeEvent<HTMLInputElement>) => setTypedName(event.target.value);
  const handleInsertClick = () => {
    if (sig) onInsert(sig);
  };

  useEffect(() => {
    if (!open || mode !== 'draw' || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(300, Math.round(rect.width * 2));
    canvas.height = Math.max(160, Math.round(rect.height * 2));
    setEmptyPad(true);
    setSig((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, [open, mode, ink]);

  useEffect(() => {
    if (!open || mode !== 'type') return;
    let alive = true;
    void (async () => {
      const result = await renderTypedSignature(typedName, ink);
      if (!alive) return;
      setSig((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return result;
      });
    })();
    return () => {
      alive = false;
    };
  }, [open, mode, typedName, ink]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create signature"
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-[460px] space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-semibold">Add Signature</h2>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close signature dialog"
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            id="edit-sig-mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'draw', label: 'Draw' },
              { value: 'type', label: 'Type' },
            ]}
          />

          <Segmented
            id="edit-sig-ink"
            value={ink}
            onChange={setInk}
            options={SIGNATURE_INKS.map((item) => ({ value: item.value, label: item.label }))}
          />
        </div>

        {mode === 'draw' ? (
          <div className="relative">
            <canvas
              ref={canvasRef}
              onPointerDown={handlePadDown}
              onPointerMove={handlePadMove}
              onPointerUp={handlePadUp}
              onPointerCancel={handlePadUp}
              aria-label="Draw signature"
              className="h-44 w-full touch-none rounded-xl border border-line-strong bg-white"
            />

            {emptyPad && (
              <span className="pointer-events-none absolute inset-0 grid place-items-center text-[14px] text-neutral-400">
                Sign here
              </span>
            )}

            <button
              type="button"
              onClick={clearPad}
              className="absolute top-2 right-2 flex items-center gap-1 rounded-lg bg-neutral-100 px-2 py-1 text-[12px] text-neutral-700 hover:bg-neutral-200"
            >
              <EraserIcon className="size-3.5" />
              <span>Clear</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <input
              value={typedName}
              onChange={handleNameChange}
              placeholder="Type your full name"
              aria-label="Signature name"
              className={inputCls}
            />

            {sig && (
              <div className="grid h-24 place-items-center rounded-xl bg-white p-3">
                <img src={sig.url} alt="Typed signature preview" className="max-h-full" />
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            <span>Cancel</span>
          </Button>

          <Button disabled={!sig} onClick={handleInsertClick}>
            <PlusIcon className="size-4" />
            <span>Insert Signature</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
