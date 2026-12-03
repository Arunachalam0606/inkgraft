import { Camera, Download, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Done, Dropzone, ErrorNote, Group, Segmented } from '../components/ui';
import { baseName, download, formatBytes } from '../lib/pdf';

const INK_COLORS = {
  black: { label: 'Black', hex: '#141518' },
  blue: { label: 'Blue', hex: '#1d3a8a' },
  red: { label: 'Red', hex: '#881337' },
} as const;

type InkKey = keyof typeof INK_COLORS;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function processThumbmark(
  source: HTMLImageElement | HTMLCanvasElement,
  opts: { threshold: number; contrast: number; softness: number; invert: boolean; ink: string; autoCrop: boolean },
): HTMLCanvasElement {
  const maxDim = 1200;
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d')!;
  ctx.drawImage(source, 0, 0, w, h);

  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  const [ir, ig, ib] = hexToRgb(opts.ink);
  const feather = Math.max(1, opts.softness);

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const adjusted = Math.min(255, Math.max(0, (lum - 128) * opts.contrast + 128));
    const inkSignal = opts.invert ? adjusted : 255 - adjusted;
    const cutoff = 255 - opts.threshold;

    let alpha = 0;
    if (inkSignal > cutoff + feather) {
      alpha = 255;
    } else if (inkSignal > cutoff - feather) {
      alpha = Math.round(((inkSignal - (cutoff - feather)) / (2 * feather)) * 255);
    }

    data[i] = ir;
    data[i + 1] = ig;
    data[i + 2] = ib;
    data[i + 3] = alpha;

    if (alpha > 16) {
      const px = (i / 4) % w;
      const py = Math.floor(i / 4 / w);
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
  }

  ctx.putImageData(img, 0, 0);

  if (!opts.autoCrop || maxX < minX || maxY < minY) {
    return work;
  }

  const pad = 20;
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(w - cx, maxX - minX + 1 + pad * 2);
  const ch = Math.min(h - cy, maxY - minY + 1 + pad * 2);

  const cropped = document.createElement('canvas');
  cropped.width = cw;
  cropped.height = ch;
  cropped.getContext('2d')!.drawImage(work, cx, cy, cw, ch, 0, 0, cw, ch);
  return cropped;
}

const CHECKER_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, #d4d4d8 25%, transparent 25%), ' +
    'linear-gradient(-45deg, #d4d4d8 25%, transparent 25%), ' +
    'linear-gradient(45deg, transparent 75%, #d4d4d8 75%), ' +
    'linear-gradient(-45deg, transparent 75%, #d4d4d8 75%)',
  backgroundSize: '20px 20px',
  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
  backgroundColor: '#f4f4f5',
};

export function ThumbmarkMaker() {
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement>();
  const [sourceName, setSourceName] = useState('thumbmark');
  const [threshold, setThreshold] = useState(135);
  const [contrast, setContrast] = useState(1.5);
  const [softness, setSoftness] = useState(16);
  const [ink, setInk] = useState<InkKey>('blue');
  const [invert, setInvert] = useState(false);
  const [autoCrop, setAutoCrop] = useState(true);
  const [cameraOn, setCameraOn] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  const previewRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  };

  useEffect(() => () => stopCamera(), []);

  useEffect(() => {
    if (!sourceCanvas || !previewRef.current) return;
    const processed = processThumbmark(sourceCanvas, {
      threshold,
      contrast,
      softness,
      invert,
      ink: INK_COLORS[ink].hex,
      autoCrop,
    });
    const out = previewRef.current;
    out.width = processed.width;
    out.height = processed.height;
    out.getContext('2d')!.drawImage(processed, 0, 0);
  }, [sourceCanvas, threshold, contrast, softness, invert, ink, autoCrop]);

  const loadFile = (file: File) => {
    setError(undefined);
    setDone(undefined);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d')!.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      setSourceCanvas(c);
      setSourceName(baseName(file.name));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError('Could not load that image file.');
    };
    img.src = url;
  };

  const startCamera = async () => {
    setError(undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOn(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch {
      setError('Camera access was denied or unavailable on this device.');
    }
  };

  const captureFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d')!.drawImage(video, 0, 0);
    setSourceCanvas(c);
    setSourceName('thumbmark-capture');
    stopCamera();
  };

  const handleDownload = async () => {
    if (!previewRef.current) return;
    const blob = await new Promise<Blob>((resolve) =>
      previewRef.current!.toBlob((b) => resolve(b!), 'image/png'),
    );
    const fileName = `${sourceName}-thumbmark.png`;
    download(blob, fileName, 'image/png');
    setDone(`Transparent PNG · ${previewRef.current.width}×${previewRef.current.height}px · ${formatBytes(blob.size)}`);
  };

  const resetAll = () => {
    stopCamera();
    setSourceCanvas(undefined);
    setDone(undefined);
    setError(undefined);
  };

  if (cameraOn) {
    return (
      <div className="max-w-[640px] space-y-4 rounded-2xl border border-line bg-surface p-5">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-medium">Position thumbprint in frame</span>
          <button
            type="button"
            onClick={stopCamera}
            aria-label="Close camera"
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X className="size-4" />
          </button>
        </div>
        <video
          ref={videoRef}
          playsInline
          muted
          className="w-full rounded-xl bg-black object-cover"
        />
        <Button onClick={captureFrame} className="w-full">
          <Camera className="size-4" />
          Capture Thumbprint
        </Button>
      </div>
    );
  }

  if (!sourceCanvas) {
    return (
      <div className="space-y-4">
        <Dropzone
          accept="image/*,.png,.jpg,.jpeg,.webp"
          label="Drop a thumbprint photo or click to choose"
          hint="PNG, JPG or WebP on white paper · stays on this device"
          onFiles={([f]) => loadFile(f)}
        />
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => void startCamera()}>
            <Camera className="size-4" />
            Capture from Camera
          </Button>
        </div>
        <ErrorNote error={error} />
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
      <div className="space-y-5 rounded-2xl border border-line bg-surface p-5 lg:sticky lg:top-6 lg:self-start">
        <Group label="Ink colour">
          <Segmented
            id="thumb-ink"
            value={ink}
            onChange={setInk}
            options={(Object.keys(INK_COLORS) as InkKey[]).map((k) => ({
              value: k,
              label: INK_COLORS[k].label,
            }))}
          />
        </Group>

        <label className="block text-[13px] text-muted">
          Threshold · {threshold}
          <input
            type="range"
            min={30}
            max={235}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
            className="mt-1 w-full accent-[var(--accent)]"
          />
        </label>

        <label className="block text-[13px] text-muted">
          Contrast · {contrast.toFixed(1)}×
          <input
            type="range"
            min={0.5}
            max={3}
            step={0.1}
            value={contrast}
            onChange={(e) => setContrast(Number(e.target.value))}
            className="mt-1 w-full accent-[var(--accent)]"
          />
        </label>

        <label className="block text-[13px] text-muted">
          Edge feather · {softness}
          <input
            type="range"
            min={1}
            max={40}
            value={softness}
            onChange={(e) => setSoftness(Number(e.target.value))}
            className="mt-1 w-full accent-[var(--accent)]"
          />
        </label>

        <div className="space-y-2.5 text-[14px]">
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              checked={autoCrop}
              onChange={(e) => setAutoCrop(e.target.checked)}
              className="size-4 accent-[var(--accent)]"
            />
            Auto-crop to thumbprint bounds
          </label>
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              checked={invert}
              onChange={(e) => setInvert(e.target.checked)}
              className="size-4 accent-[var(--accent)]"
            />
            Invert (light ink on dark background)
          </label>
        </div>

        <Button onClick={() => void handleDownload()} className="w-full">
          <Download className="size-4" />
          Download Transparent PNG
        </Button>

        <Button variant="secondary" onClick={resetAll} className="w-full">
          <RotateCcw className="size-4" />
          Choose another image
        </Button>

        <ErrorNote error={error} />
        <Done show={!!done} title="Thumbmark downloaded" detail={done} onAgain={resetAll} />
      </div>

      <div>
        <p className="mb-2 text-[12px] text-faint">Transparent PNG preview (checkered background)</p>
        <div
          style={CHECKER_STYLE}
          className="grid min-h-[360px] place-items-center overflow-hidden rounded-2xl border border-line p-6"
        >
          <canvas
            ref={previewRef}
            aria-label="Transparent thumbmark preview"
            className="max-h-[520px] max-w-full object-contain"
          />
        </div>
      </div>
    </div>
  );
}
