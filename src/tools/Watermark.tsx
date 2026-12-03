import { useState } from 'react';
import { Button, Done, Dropzone, ErrorNote, Field, FileChip, Group, Segmented, inputCls } from '../components/ui';
import { PreviewPane, friendly, usePreview, useSinglePdf } from '../components/pages';
import { baseName, download, formatBytes, readBytes } from '../lib/pdf';
import { imageWatermark, unsupportedChars, watermark, type ImagePosition, type WatermarkOpts } from '../lib/ops';

const COLORS: Record<string, [number, number, number]> = { grey: [0.45, 0.47, 0.5], red: [0.85, 0.15, 0.2], blue: [0.18, 0.31, 0.85] };

export default function Watermark() {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [text, setText] = useState('CONFIDENTIAL');
  const [size, setSize] = useState(56);
  const [opacity, setOpacity] = useState(0.18);
  const [angle, setAngle] = useState(45);
  const [color, setColor] = useState('grey');
  const [mode, setMode] = useState<'text' | 'image'>('text');
  const [img, setImg] = useState<{ name: string; key: string; bytes: Uint8Array }>();
  const [scale, setScale] = useState(0.4);
  const [position, setPosition] = useState<ImagePosition>('center');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();
  const opts: WatermarkOpts = { text: text.trim() || ' ', size, opacity, angle, color: COLORS[color] };
  const bad = unsupportedChars(text);
  const badMsg = bad.length ? `The built-in PDF font can’t draw ${bad.slice(0, 3).join(' ')} — use Latin letters, digits and punctuation.` : undefined;
  const imgOpts = { opacity, scale, angle, position };
  const stamp = (b: Uint8Array) => (mode === 'image' ? imageWatermark(b, img!.bytes, imgOpts) : watermark(b, opts));
  const ready = mode === 'image' ? !!img : !!text.trim() && !badMsg;
  const preview = usePreview(ready ? pdf : undefined, stamp, mode === 'image' ? JSON.stringify([imgOpts, img?.key]) : JSON.stringify(opts));
  const pickImage = async (f: File) => setImg({ name: f.name, key: `${f.name}:${f.size}:${f.lastModified}`, bytes: await readBytes(f) });

  const run = async () => {
    if (!pdf || !ready) return;
    setBusy(true); setError(undefined);
    try {
      const bytes = await stamp(pdf.bytes);
      const name = `${baseName(pdf.file.name)}-watermarked.pdf`;
      download(bytes, name);
      setDone(`${pdf.count} pages stamped · ${formatBytes(bytes.length)} · ${name}`);
    } catch (e) { setError(friendly(e)); } finally { setBusy(false); }
  };
  const again = () => { reset(); setDone(undefined); };

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;
  return (
    <div>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={again} />
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className="space-y-5 rounded-2xl border border-line bg-surface p-5">
          <Segmented id="wm-mode" value={mode} onChange={setMode} options={[{ value: 'text', label: 'Text' }, { value: 'image', label: 'Image' }]} />
          {mode === 'text' ? (
            <>
              <Field label="Text"><input value={text} maxLength={60} onChange={(e) => setText(e.target.value)} className={inputCls} /></Field>
              <Field label={`Size · ${size} pt`}><input type="range" min={16} max={140} value={size} onChange={(e) => setSize(+e.target.value)} className="w-full accent-[var(--accent)]" /></Field>
            </>
          ) : (
            <>
              <Field label="Image (PNG or JPG)" hint={img ? img.name : 'Logos with a transparent background work best.'}>
                <input type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickImage(f).catch(() => setError('That image couldn’t be read.')); }} className={`${inputCls} file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-fg`} />
              </Field>
              <Field label={`Scale · ${Math.round(scale * 100)}% of page width`}><input type="range" min={0.05} max={1} step={0.01} value={scale} onChange={(e) => setScale(+e.target.value)} className="w-full accent-[var(--accent)]" /></Field>
              <Group label="Position">
                <Segmented id="wm-pos" value={position} onChange={setPosition} options={[{ value: 'center', label: 'Centre' }, { value: 'tiled', label: 'Tiled' }, { value: 'top-left', label: 'Top left' }, { value: 'top-right', label: 'Top right' }, { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-right', label: 'Bottom right' }]} />
              </Group>
            </>
          )}
          <Field label={`Opacity · ${Math.round(opacity * 100)}%`}><input type="range" min={0.05} max={mode === 'image' ? 1 : 0.8} step={0.01} value={opacity} onChange={(e) => setOpacity(+e.target.value)} className="w-full accent-[var(--accent)]" /></Field>
          <Group label={mode === 'image' ? 'Rotation' : 'Angle'}><Segmented id="wm-angle" value={angle} onChange={setAngle} options={[{ value: 0, label: '0°' }, { value: 30, label: '30°' }, { value: 45, label: '45°' }, { value: 90, label: '90°' }]} /></Group>
          {mode === 'text' && <Group label="Colour"><Segmented id="wm-color" value={color} onChange={setColor} options={[{ value: 'grey', label: 'Grey' }, { value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }]} /></Group>}
          <Button busy={busy} disabled={!ready || !!preview.err} onClick={run} className="w-full">Add watermark to {pdf.count} page{pdf.count > 1 ? 's' : ''}</Button>
          <ErrorNote error={(mode === 'text' && badMsg) || preview.err || error} />
        </div>
        <PreviewPane url={preview.url} />
      </div>
      <Done show={!!done} title="Watermarked — downloading" detail={done} onAgain={again} />
    </div>
  );
}
