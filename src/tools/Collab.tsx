import {
  Check,
  Copy,
  Download,
  Eraser,
  Highlighter,
  ImagePlus,
  Minus,
  Pen,
  Radio,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Button, Checkbox, Done, Dropzone, ErrorNote, FileChip, Group, Segmented, Slider, inputCls } from '../components/ui';
import { iceConfig } from '../lib/ice';
import { safeName } from '../lib/ops4';
import { MAX_STROKES, parseBoardMsg, transferProblem } from '../lib/p2pGuard';
import { download, formatBytes, openPdf, readBytes, renderPage } from '../lib/pdf';

const ACROSS_LABEL = "Connect across networks (uses Google's public STUN server to find your public address)";

function AcrossNetworks({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="space-y-1.5 rounded-xl border border-line bg-bg p-3 text-[13px] text-muted">
      <Checkbox checked={value} onChange={onChange}>{ACROSS_LABEL}</Checkbox>
      <p>
        The file goes directly between the two browsers and nothing is uploaded. Off, this works on the same network only.
        The connection codes contain your IP addresses, so share them only with the person you are connecting to.
      </p>
    </div>
  );
}

function encodeSignal(desc: RTCSessionDescriptionInit): string {
  const json = JSON.stringify(desc);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function decodeSignal(code: string): RTCSessionDescriptionInit {
  const clean = code.trim();
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as RTCSessionDescriptionInit;
}

function waitForIceComplete(pc: RTCPeerConnection, timeoutMs = 2500): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(cleanup, timeoutMs);
    function onChange() {
      if (pc.iceGatheringState === 'complete') cleanup();
    }
    function cleanup() {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    }
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function CopyButton({ value, label = 'Copy code' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <Button variant="secondary" onClick={() => void copy()} className="px-3.5 py-1.5 text-[12.5px]">
      {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
      {copied ? 'Copied' : label}
    </Button>
  );
}

// ---------- P2P Direct File Share (WebRTC DataChannel) ----------

interface FileMetaMsg {
  kind: 'meta';
  name: string;
  size: number;
  type: string;
}

interface EofMsg {
  kind: 'eof';
}

export function P2pShare() {
  const [across, setAcross] = useState(false);
  const [role, setRole] = useState<'send' | 'receive'>('send');
  const [file, setFile] = useState<File>();
  const [offerCode, setOfferCode] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [remoteInput, setRemoteInput] = useState('');
  const [status, setStatus] = useState<'idle' | 'waiting' | 'connected' | 'transferring' | 'done'>('idle');
  const [progress, setProgress] = useState(0);
  const [receivedMeta, setReceivedMeta] = useState<FileMetaMsg>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);

  const cleanupRtc = useCallback(() => {
    dcRef.current?.close();
    pcRef.current?.close();
    dcRef.current = null;
    pcRef.current = null;
  }, []);

  useEffect(() => () => cleanupRtc(), [cleanupRtc]);

  const resetAll = () => {
    cleanupRtc();
    setFile(undefined);
    setOfferCode('');
    setAnswerCode('');
    setRemoteInput('');
    setStatus('idle');
    setProgress(0);
    setReceivedMeta(undefined);
    setError(undefined);
    setDone(undefined);
  };

  const sendFileOverChannel = async (dc: RTCDataChannel, target: File) => {
    setStatus('transferring');
    setProgress(0);
    const meta: FileMetaMsg = {
      kind: 'meta',
      name: target.name,
      size: target.size,
      type: target.type || 'application/octet-stream',
    };
    dc.send(JSON.stringify(meta));

    const chunkSize = 32 * 1024;
    const buffer = await target.arrayBuffer();
    let offset = 0;

    while (offset < buffer.byteLength) {
      if (dc.bufferedAmount > 512 * 1024) {
        await new Promise<void>((resolve) => {
          const onLow = () => {
            dc.removeEventListener('bufferedamountlow', onLow);
            resolve();
          };
          dc.bufferedAmountLowThreshold = 128 * 1024;
          dc.addEventListener('bufferedamountlow', onLow);
        });
      }
      const slice = buffer.slice(offset, offset + chunkSize);
      dc.send(slice);
      offset += slice.byteLength;
      setProgress(Math.min(1, offset / Math.max(1, buffer.byteLength)));
    }

    const eof: EofMsg = { kind: 'eof' };
    dc.send(JSON.stringify(eof));
    setStatus('done');
    setDone(`Sent ${target.name} (${formatBytes(target.size)}) directly to peer.`);
  };

  const createOffer = async () => {
    if (!file) return;
    setError(undefined);
    cleanupRtc();
    try {
      const pc = new RTCPeerConnection(iceConfig(across));
      pcRef.current = pc;
      const dc = pc.createDataChannel('file-transfer', { ordered: true });
      dc.binaryType = 'arraybuffer';
      dcRef.current = dc;

      dc.onopen = () => {
        setStatus('connected');
        void sendFileOverChannel(dc, file);
      };
      dc.onerror = () => setError('DataChannel error occurred during transfer.');

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceComplete(pc);
      if (pc.localDescription) {
        setOfferCode(encodeSignal(pc.localDescription));
        setStatus('waiting');
      }
    } catch (e) {
      setError(`Could not create offer: ${(e as Error).message}`);
    }
  };

  const acceptAnswer = async () => {
    if (!pcRef.current || !remoteInput.trim()) return;
    setError(undefined);
    try {
      const desc = decodeSignal(remoteInput);
      await pcRef.current.setRemoteDescription(desc);
    } catch {
      setError('Invalid Answer code. Make sure you pasted the entire code.');
    }
  };

  const createAnswer = async () => {
    if (!remoteInput.trim()) return;
    setError(undefined);
    cleanupRtc();
    try {
      const pc = new RTCPeerConnection(iceConfig(across));
      pcRef.current = pc;

      let incomingMeta: FileMetaMsg | undefined;
      const chunks: ArrayBuffer[] = [];
      let receivedBytes = 0;

      pc.ondatachannel = (event) => {
        const dc = event.channel;
        dc.binaryType = 'arraybuffer';
        dcRef.current = dc;
        dc.onopen = () => setStatus('connected');

        const fail = (why: string) => {
          chunks.length = 0;
          incomingMeta = undefined;
          dc.close();
          setStatus('idle');
          setError(why);
        };

        dc.onmessage = (msg) => {
          if (typeof msg.data === 'string') {
            let parsed: FileMetaMsg | EofMsg;
            try { parsed = JSON.parse(msg.data) as FileMetaMsg | EofMsg; } catch { return fail('The sender sent a message that could not be read.'); }
            if (parsed?.kind === 'meta') {
              const problem = transferProblem(parsed.size, 0);
              if (problem) return fail(problem);
              incomingMeta = parsed;
              chunks.length = 0;
              receivedBytes = 0;
              setReceivedMeta(parsed);
              setStatus('transferring');
              setProgress(0);
            } else if (parsed?.kind === 'eof' && incomingMeta) {
              if (receivedBytes !== incomingMeta.size) return fail('The transfer ended before the whole file arrived. Ask the sender to try again.');
              const name = safeName(String(incomingMeta.name), 'received-file');
              download(new Blob(chunks, { type: 'application/octet-stream' }), name, 'application/octet-stream');
              setStatus('done');
              setProgress(1);
              setDone(`Received ${name} (${formatBytes(incomingMeta.size)})`);
            }
          } else if (msg.data instanceof ArrayBuffer) {
            if (!incomingMeta) return fail('The sender sent data before announcing a file.');
            receivedBytes += msg.data.byteLength;
            const problem = transferProblem(incomingMeta.size, receivedBytes);
            if (problem) return fail(problem);
            chunks.push(msg.data);
            setProgress(Math.min(1, receivedBytes / Math.max(1, incomingMeta.size)));
          }
        };
      };

      const offer = decodeSignal(remoteInput);
      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceComplete(pc);
      if (pc.localDescription) {
        setAnswerCode(encodeSignal(pc.localDescription));
        setStatus('waiting');
      }
    } catch {
      setError('Invalid Offer code or WebRTC connection failed.');
    }
  };

  return (
    <div className="max-w-[720px] space-y-6">
      <AcrossNetworks value={across} onChange={setAcross} />
      <Group label="Mode">
        <Segmented
          id="p2p-role"
          value={role}
          onChange={(r) => {
            resetAll();
            setRole(r);
          }}
          options={[
            { value: 'send', label: 'Send a file' },
            { value: 'receive', label: 'Receive a file' },
          ]}
        />
      </Group>

      {role === 'send' ? (
        <div className="space-y-5">
          {!file ? (
            <Dropzone
              accept=""
              label="Drop any file to share directly via WebRTC"
              hint="Encrypted peer-to-peer transfer · sent directly between browsers, nothing is uploaded"
              onFiles={([f]) => setFile(f)}
            />
          ) : (
            <div className="space-y-4 rounded-2xl border border-line bg-surface p-5">
              <FileChip file={file} onRemove={resetAll} />

              {!offerCode ? (
                <Button onClick={() => void createOffer()} className="w-full">
                  Create Offer Code
                </Button>
              ) : (
                <div className="space-y-4">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[13px] font-medium text-muted">
                        1. Copy Offer Code &amp; send to recipient
                      </span>
                      <CopyButton value={offerCode} label="Copy Offer" />
                    </div>
                    <textarea dir="auto"
                      readOnly
                      value={offerCode}
                      rows={3}
                      aria-label="WebRTC Offer Code"
                      className="w-full resize-none rounded-xl border border-line bg-bg p-3 font-mono text-[11.5px] text-muted outline-none"
                    />
                  </div>

                  {status === 'waiting' && (
                    <div className="space-y-2">
                      <span className="block text-[13px] font-medium text-muted">
                        2. Paste recipient’s Answer Code
                      </span>
                      <textarea dir="auto"
                        value={remoteInput}
                        onChange={(e) => setRemoteInput(e.target.value)}
                        rows={3}
                        placeholder="Paste Answer code here…"
                        aria-label="Paste Answer Code"
                        className="w-full resize-none rounded-xl border border-line-strong bg-bg p-3 font-mono text-[11.5px] outline-none focus:border-line-strong"
                      />
                      <Button
                        onClick={() => void acceptAnswer()}
                        disabled={!remoteInput.trim()}
                        className="w-full"
                      >
                        Connect &amp; Send File
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border border-line bg-surface p-5">
          {!answerCode ? (
            <div className="space-y-3">
              <span className="block text-[13px] font-medium text-muted">
                1. Paste the sender’s Offer Code
              </span>
              <textarea dir="auto"
                value={remoteInput}
                onChange={(e) => setRemoteInput(e.target.value)}
                rows={4}
                placeholder="Paste Offer code here…"
                aria-label="Paste Offer Code"
                className="w-full resize-none rounded-xl border border-line-strong bg-bg p-3 font-mono text-[11.5px] outline-none focus:border-line-strong"
              />
              <Button
                onClick={() => void createAnswer()}
                disabled={!remoteInput.trim()}
                className="w-full"
              >
                Create Answer Code
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-muted">
                  2. Copy Answer Code &amp; send back to sender
                </span>
                <CopyButton value={answerCode} label="Copy Answer" />
              </div>
              <textarea dir="auto"
                readOnly
                value={answerCode}
                rows={3}
                aria-label="WebRTC Answer Code"
                className="w-full resize-none rounded-xl border border-line bg-bg p-3 font-mono text-[11.5px] text-muted outline-none"
              />
              <p className="text-[12.5px] text-muted">
                {status === 'waiting' && 'Waiting for sender to connect…'}
                {status === 'connected' && 'Connected! Waiting for file…'}
                {status === 'transferring' && receivedMeta && `Receiving ${receivedMeta.name}…`}
              </p>
            </div>
          )}
        </div>
      )}

      {(status === 'transferring' || status === 'done') && (
        <div className="rounded-2xl border border-line bg-surface p-4" aria-live="polite">
          <div className="mb-1.5 flex justify-between text-[12.5px] text-muted">
            <span>{status === 'done' ? 'Transfer complete' : 'Transferring directly…'}</span>
            <span className="tabular-nums">{Math.round(progress * 100)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </div>
      )}

      <ErrorNote error={error} />
      <Done show={!!done} title="P2P transfer complete" detail={done} onAgain={resetAll} />
    </div>
  );
}

// ---------- Collaborative Whiteboard (Solo + Optional WebRTC Peer Sync) ----------

type DrawTool = 'pen' | 'highlighter' | 'eraser' | 'line' | 'rect';

interface Stroke {
  id: string;
  tool: DrawTool;
  color: string;
  size: number;
  points: { x: number; y: number }[];
}

type SyncMsg =
  | { kind: 'stroke'; stroke: Stroke }
  | { kind: 'undo'; id: string }
  | { kind: 'clear' }
  | { kind: 'snapshot'; strokes: Stroke[] };

const BOARD_W = 1200;
const BOARD_H = 800;
const PALETTE = ['#18181b', '#1d4ed8', '#dc2626', '#15803d', '#d97706', '#7c3aed'] as const;

function drawStrokeOnCtx(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = stroke.size;

  if (stroke.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
  } else if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size * 2.4;
  } else {
    ctx.strokeStyle = stroke.color;
  }

  const pts = stroke.points;
  ctx.beginPath();
  if (stroke.tool === 'line' && pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    ctx.moveTo(first.x, first.y);
    ctx.lineTo(last.x, last.y);
  } else if (stroke.tool === 'rect' && pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    ctx.rect(first.x, first.y, last.x - first.x, last.y - first.y);
  } else {
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    if (pts.length === 1) ctx.lineTo(pts[0].x + 0.01, pts[0].y + 0.01);
  }
  ctx.stroke();
  ctx.restore();
}

export function CollabWhiteboard() {
  const [tool, setTool] = useState<DrawTool>('pen');
  const [color, setColor] = useState<string>(PALETTE[0]);
  const [size, setSize] = useState(4);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [bgImage, setBgImage] = useState<HTMLCanvasElement | null>(null);

  // WebRTC optional peer sync state
  const [across, setAcross] = useState(false);
  const [showSync, setShowSync] = useState(false);
  const [syncRole, setSyncRole] = useState<'host' | 'join'>('host');
  const [offerCode, setOfferCode] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [remoteInput, setRemoteInput] = useState('');
  const [peerConnected, setPeerConnected] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgFileRef = useRef<HTMLInputElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const strokesRef = useRef<Stroke[]>(strokes);
  strokesRef.current = strokes;

  const closeRtc = useCallback(() => {
    dcRef.current?.close();
    pcRef.current?.close();
    dcRef.current = null;
    pcRef.current = null;
    setPeerConnected(false);
  }, []);

  useEffect(() => () => closeRtc(), [closeRtc]);

  const sendSync = (msg: SyncMsg) => {
    if (dcRef.current?.readyState === 'open') {
      dcRef.current.send(JSON.stringify(msg));
    }
  };

  // Redraw ink layer whenever strokes or draft change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, BOARD_W, BOARD_H);
    for (const s of strokes) drawStrokeOnCtx(ctx, s);
    if (draft) drawStrokeOnCtx(ctx, draft);
  }, [strokes, draft]);

  const getBoardPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * BOARD_W,
      y: ((e.clientY - rect.top) / rect.height) * BOARD_H,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    canvasRef.current!.setPointerCapture(e.pointerId);
    const pt = getBoardPoint(e);
    setDraft({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      tool,
      color,
      size,
      points: [pt],
    });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draft) return;
    const pt = getBoardPoint(e);
    setDraft((cur) => {
      if (!cur) return null;
      if (cur.tool === 'line' || cur.tool === 'rect') {
        return { ...cur, points: [cur.points[0], pt] };
      }
      return { ...cur, points: [...cur.points, pt] };
    });
  };

  const onPointerUp = () => {
    if (!draft) return;
    const finished = draft;
    setDraft(null);
    setStrokes((prev) => [...prev, finished].slice(-MAX_STROKES));
    sendSync({ kind: 'stroke', stroke: finished });
  };

  const handleUndo = () => {
    if (strokes.length === 0) return;
    const last = strokes[strokes.length - 1];
    setStrokes((prev) => prev.slice(0, -1));
    sendSync({ kind: 'undo', id: last.id });
  };

  const handleClear = () => {
    setStrokes([]);
    sendSync({ kind: 'clear' });
  };

  const handleBgUpload = async (file: File) => {
    setError(undefined);
    try {
      const target = document.createElement('canvas');
      target.width = BOARD_W;
      target.height = BOARD_H;
      const ctx = target.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, BOARD_W, BOARD_H);

      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        const bytes = await readBytes(file);
        const doc = await openPdf(bytes);
        try {
          const rendered = await renderPage(doc, 1, { width: BOARD_W });
          const scale = Math.min(BOARD_W / rendered.width, BOARD_H / rendered.height);
          const w = rendered.width * scale;
          const h = rendered.height * scale;
          ctx.drawImage(rendered, (BOARD_W - w) / 2, (BOARD_H - h) / 2, w, h);
        } finally {
          void doc.loadingTask.destroy();
        }
      } else {
        const url = URL.createObjectURL(file);
        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const scale = Math.min(BOARD_W / img.naturalWidth, BOARD_H / img.naturalHeight);
            const w = img.naturalWidth * scale;
            const h = img.naturalHeight * scale;
            ctx.drawImage(img, (BOARD_W - w) / 2, (BOARD_H - h) / 2, w, h);
            URL.revokeObjectURL(url);
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Invalid image file'));
          };
          img.src = url;
        });
      }
      setBgImage(target);
    } catch (e) {
      setError(`Could not load background: ${(e as Error).message}`);
    }
  };

  const buildCompositeCanvas = () => {
    const out = document.createElement('canvas');
    out.width = BOARD_W;
    out.height = BOARD_H;
    const ctx = out.getContext('2d')!;
    if (bgImage) {
      ctx.drawImage(bgImage, 0, 0);
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, BOARD_W, BOARD_H);
    }
    if (canvasRef.current) {
      ctx.drawImage(canvasRef.current, 0, 0);
    }
    return out;
  };

  const exportPng = async () => {
    const composite = buildCompositeCanvas();
    const blob = await new Promise<Blob>((resolve) => composite.toBlob((b) => resolve(b!), 'image/png'));
    download(blob, 'whiteboard.png', 'image/png');
    setDone(`PNG exported · ${BOARD_W}×${BOARD_H}px · ${formatBytes(blob.size)}`);
  };

  const exportPdf = async () => {
    const composite = buildCompositeCanvas();
    const blob = await new Promise<Blob>((resolve) => composite.toBlob((b) => resolve(b!), 'image/png'));
    const doc = await PDFDocument.create();
    const img = await doc.embedPng(new Uint8Array(await blob.arrayBuffer()));
    doc.addPage([BOARD_W * 0.75, BOARD_H * 0.75]).drawImage(img, {
      x: 0,
      y: 0,
      width: BOARD_W * 0.75,
      height: BOARD_H * 0.75,
    });
    const out = await doc.save();
    download(out, 'whiteboard.pdf');
    setDone(`PDF exported · 1 page · ${formatBytes(out.length)}`);
  };

  const bindChannel = (dc: RTCDataChannel, sendInitialSnapshot: boolean) => {
    dcRef.current = dc;
    dc.onopen = () => {
      setPeerConnected(true);
      if (sendInitialSnapshot && strokesRef.current.length > 0) {
        dc.send(JSON.stringify({ kind: 'snapshot', strokes: strokesRef.current } satisfies SyncMsg));
      }
    };
    dc.onclose = () => setPeerConnected(false);
    dc.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      const msg = parseBoardMsg(ev.data) as SyncMsg | undefined;
      if (!msg) return;
      if (msg.kind === 'stroke') {
        setStrokes((prev) => [...prev, msg.stroke].slice(-MAX_STROKES)); // drop the oldest beyond the cap
      } else if (msg.kind === 'undo') {
        setStrokes((prev) => prev.filter((s) => s.id !== msg.id));
      } else if (msg.kind === 'clear') {
        setStrokes([]);
      } else if (msg.kind === 'snapshot') {
        setStrokes(msg.strokes);
      }
    };
  };

  const hostBoard = async () => {
    setError(undefined);
    closeRtc();
    try {
      const pc = new RTCPeerConnection(iceConfig(across));
      pcRef.current = pc;
      const dc = pc.createDataChannel('whiteboard', { ordered: true });
      bindChannel(dc, true);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceComplete(pc);
      if (pc.localDescription) setOfferCode(encodeSignal(pc.localDescription));
    } catch (e) {
      setError(`Could not host session: ${(e as Error).message}`);
    }
  };

  const connectHostAnswer = async () => {
    if (!pcRef.current || !remoteInput.trim()) return;
    setError(undefined);
    try {
      await pcRef.current.setRemoteDescription(decodeSignal(remoteInput));
    } catch {
      setError('Invalid Answer code.');
    }
  };

  const joinBoard = async () => {
    if (!remoteInput.trim()) return;
    setError(undefined);
    closeRtc();
    try {
      const pc = new RTCPeerConnection(iceConfig(across));
      pcRef.current = pc;
      pc.ondatachannel = (ev) => bindChannel(ev.channel, false);
      await pc.setRemoteDescription(decodeSignal(remoteInput));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceComplete(pc);
      if (pc.localDescription) setAnswerCode(encodeSignal(pc.localDescription));
    } catch {
      setError('Invalid Offer code.');
    }
  };

  const toolButtons: { id: DrawTool; label: string; icon: typeof Pen }[] = [
    { id: 'pen', label: 'Pen', icon: Pen },
    { id: 'highlighter', label: 'Highlighter', icon: Highlighter },
    { id: 'line', label: 'Line', icon: Minus },
    { id: 'rect', label: 'Rectangle', icon: Square },
    { id: 'eraser', label: 'Eraser', icon: Eraser },
  ];

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {toolButtons.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              aria-pressed={tool === id}
              title={label}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[13px] transition-colors ${
                tool === id ? 'bg-fg text-bg' : 'text-muted hover:bg-surface-2 hover:text-fg'
              }`}
            >
              <Icon className="size-3.5" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {PALETTE.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => setColor(hex)}
              aria-label={`Color ${hex}`}
              className={`size-6 rounded-full border-2 transition-transform ${
                color === hex ? 'scale-110 border-accent' : 'border-transparent'
              }`}
              style={{ backgroundColor: hex }}
            />
          ))}
          <div className="ml-2 w-40"><Slider label="Size" value={size} min={2} max={20} onChange={setSize} /></div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" onClick={handleUndo} disabled={strokes.length === 0} className="px-3 py-1.5 text-[12.5px]">
            <Undo2 className="size-3.5" />
            Undo
          </Button>
          <Button variant="secondary" onClick={handleClear} disabled={strokes.length === 0} className="px-3 py-1.5 text-[12.5px]">
            <Trash2 className="size-3.5" />
            Clear
          </Button>
          <Button variant="secondary" onClick={() => bgFileRef.current?.click()} className="px-3 py-1.5 text-[12.5px]">
            <ImagePlus className="size-3.5" />
            Background
          </Button>
          <input
            ref={bgFileRef}
            type="file"
            hidden
            accept="image/*,.png,.jpg,.jpeg,.webp,application/pdf,.pdf"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleBgUpload(f);
              e.target.value = '';
            }}
          />
          <Button
            variant="secondary"
            onClick={() => setShowSync((s) => !s)}
            className="px-3 py-1.5 text-[12.5px]"
          >
            <Radio className={`size-3.5 ${peerConnected ? 'text-success' : ''}`} />
            {peerConnected ? 'Peer Connected' : 'Peer Sync'}
          </Button>
        </div>
      </div>

      {/* Optional WebRTC Peer Sync panel */}
      {showSync && (
        <div className="space-y-4 rounded-2xl border border-line bg-surface p-5">
          <AcrossNetworks value={across} onChange={setAcross} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              id="wb-sync-role"
              value={syncRole}
              onChange={(r) => {
                closeRtc();
                setOfferCode('');
                setAnswerCode('');
                setRemoteInput('');
                setSyncRole(r);
              }}
              options={[
                { value: 'host', label: 'Host session' },
                { value: 'join', label: 'Join session' },
              ]}
            />
            {peerConnected && (
              <span className="text-[12.5px] font-medium text-success">
                Live WebRTC sync active
              </span>
            )}
          </div>

          {syncRole === 'host' ? (
            !offerCode ? (
              <Button onClick={() => void hostBoard()}>Create Offer Code</Button>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] text-muted">1. Send Offer to peer</span>
                    <CopyButton value={offerCode} />
                  </div>
                  <textarea dir="auto" readOnly value={offerCode} rows={2} className={`${inputCls} font-mono text-[11px]`} />
                </div>
                <div className="space-y-2">
                  <span className="block text-[12.5px] text-muted">2. Paste peer’s Answer</span>
                  <div className="flex gap-2">
                    <input dir="auto"
                      value={remoteInput}
                      onChange={(e) => setRemoteInput(e.target.value)}
                      placeholder="Paste Answer code…"
                      className={`${inputCls} font-mono text-[11px]`}
                    />
                    <Button onClick={() => void connectHostAnswer()} disabled={!remoteInput.trim() || peerConnected}>
                      Connect
                    </Button>
                  </div>
                </div>
              </div>
            )
          ) : !answerCode ? (
            <div className="flex flex-wrap gap-2">
              <input dir="auto"
                value={remoteInput}
                onChange={(e) => setRemoteInput(e.target.value)}
                placeholder="Paste Host’s Offer code…"
                className={`${inputCls} flex-1 font-mono text-[11px]`}
              />
              <Button onClick={() => void joinBoard()} disabled={!remoteInput.trim()}>
                Create Answer Code
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] text-muted">Send this Answer code back to the host</span>
                <CopyButton value={answerCode} />
              </div>
              <textarea dir="auto" readOnly value={answerCode} rows={2} className={`${inputCls} font-mono text-[11px]`} />
            </div>
          )}
        </div>
      )}

      {/* Drawing Surface */}
      <div className="relative overflow-hidden rounded-2xl border border-line bg-white shadow-[0_20px_60px_-25px_rgb(0_0_0/0.6)]">
        {bgImage && (
          <img
            src={bgImage.toDataURL('image/png')}
            alt="Whiteboard background"
            className="pointer-events-none block w-full select-none"
          />
        )}
        <canvas
          ref={canvasRef}
          width={BOARD_W}
          height={BOARD_H}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          aria-label="Collaborative whiteboard canvas"
          className={`${bgImage ? 'absolute inset-0 h-full w-full' : 'block w-full'} cursor-crosshair touch-none`}
        />
      </div>

      {/* Export bar */}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button variant="secondary" onClick={() => void exportPng()}>
          <Download className="size-4" />
          Export PNG
        </Button>
        <Button onClick={() => void exportPdf()}>
          <Download className="size-4" />
          Export PDF
        </Button>
      </div>

      <ErrorNote error={error} />
      <Done show={!!done} title="Whiteboard exported" detail={done} onAgain={() => setDone(undefined)} />
    </div>
  );
}
