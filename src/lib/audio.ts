// Pure helpers for Audio to PDF: mono 16 kHz conversion, silence-aware windowing for Whisper, timestamped segments,
// transcript text <-> paragraphs, and compose.ts blocks. No DOM, no Web Audio, no model.
import type { Block } from './compose.ts';

export const RATE = 16000;

/** Average of all channels (Web Audio gives one Float32Array per channel). */
export function downmix(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i] / channels.length;
  return out;
}

/**
 * Resample by averaging the source samples that fall in each output sample's span (a box low-pass, so downsampling
 * 44.1/48 kHz speech does not alias badly), or by linear interpolation when upsampling.
 */
export function resample(data: Float32Array, from: number, to = RATE): Float32Array {
  if (from === to) return data;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(data.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = i * ratio, b = a + ratio;
    if (ratio > 1) {
      let sum = 0, n = 0;
      for (let j = Math.floor(a); j < Math.min(data.length, Math.ceil(b)); j++) { sum += data[j]; n++; }
      out[i] = n ? sum / n : 0;
    } else {
      const j = Math.floor(a), t = a - j;
      out[i] = data[j] * (1 - t) + (data[j + 1] ?? data[j]) * t;
    }
  }
  return out;
}

export const toMono16k = (channels: Float32Array[], rate: number) => resample(downmix(channels), rate, RATE);

const rms = (d: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let i = a; i < b; i++) s += d[i] * d[i];
  return Math.sqrt(s / Math.max(1, b - a));
};

export interface Window { start: number; end: number; silent: boolean }

/**
 * Cut audio into ≤ `maxSec` windows (Whisper's 30 s), ending each one at the quietest 20 ms frame of its last
 * `searchSec`, so words are rarely split. Windows quieter than `silence` RMS are flagged: Whisper invents text on silence.
 */
export function planWindows(d: Float32Array, o: { rate?: number; maxSec?: number; searchSec?: number; silence?: number } = {}): Window[] {
  const rate = o.rate ?? RATE, max = Math.floor((o.maxSec ?? 30) * rate), search = Math.floor((o.searchSec ?? 5) * rate);
  const frame = Math.floor(rate * 0.02), silence = o.silence ?? 0.004;
  const out: Window[] = [];
  let start = 0;
  while (start < d.length) {
    let end = Math.min(d.length, start + max);
    if (end < d.length) {
      let best = end, quiet = Infinity;
      for (let f = end - frame; f >= Math.max(start + 1, end - search); f -= frame) {
        const e = rms(d, f, f + frame);
        if (e < quiet) { quiet = e; best = f + (frame >> 1); }
      }
      end = best;
    }
    out.push({ start, end, silent: rms(d, start, end) < silence });
    start = end;
  }
  return out;
}

export interface Segment { start: number; end: number; text: string }

/** Whisper chunks of one window → absolute-time segments. An open end (cut mid-sentence) becomes the window's end. */
export function toSegments(chunks: { timestamp: [number, number | null]; text: string }[], offsetSec: number, windowSec: number): Segment[] {
  return chunks
    .map((c) => ({ start: offsetSec + c.timestamp[0], end: offsetSec + (c.timestamp[1] ?? windowSec), text: c.text.trim() }))
    .filter((s) => s.text);
}

/** Drop consecutive repeats (a Whisper loop on noise) and segments that are only punctuation or "[Music]"-style tags. */
export const cleanSegments = (segs: Segment[]) =>
  segs.filter((s, i) => /[\p{L}\p{N}]/u.test(s.text.replace(/\[[^\]]*\]|\([^)]*\)/g, '')) && s.text !== segs[i - 1]?.text);

export interface Paragraph { start?: number; text: string }

/** Midpoints (seconds) of stretches quieter than `silence` RMS lasting at least `minSec`: the speaker's pauses. */
export function findPauses(d: Float32Array, o: { rate?: number; minSec?: number; silence?: number } = {}): number[] {
  const rate = o.rate ?? RATE, frame = Math.floor(rate * 0.02), min = (o.minSec ?? 1.2) * rate, silence = o.silence ?? 0.004;
  const out: number[] = [];
  let from = -1;
  for (let f = 0; f <= d.length; f += frame) {
    const quiet = f < d.length && rms(d, f, Math.min(d.length, f + frame)) < silence;
    if (quiet && from < 0) from = f;
    if (!quiet && from >= 0) { if (f - from >= min) out.push((from + f) / 2 / rate); from = -1; }
  }
  return out;
}

/**
 * Group segments into paragraphs: at a pause (from findPauses: Whisper's own timestamps run on through silences),
 * at a timestamp gap over `gapSec`, or at a sentence end once a paragraph passes `maxChars`.
 */
export function toParagraphs(segs: Segment[], o: { pauses?: number[]; gapSec?: number; maxChars?: number } = {}): Paragraph[] {
  const gap = o.gapSec ?? 2, max = o.maxChars ?? 600, pauses = o.pauses ?? [];
  const out: Paragraph[] = [];
  let cur: Paragraph | undefined, prev: Segment | undefined, p = 0;
  for (const s of segs) {
    let paused = false;
    while (p < pauses.length && pauses[p] <= s.start + 1) { if (prev && pauses[p] > prev.start) paused = true; p++; }
    if (!cur || paused || s.start - prev!.end > gap || (cur.text.length > max && /[.!?…]["')\]]?$/.test(cur.text))) out.push(cur = { start: s.start, text: s.text });
    else cur.text += ` ${s.text}`;
    prev = s;
  }
  return out;
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

const STAMP = /^\[(?:(\d+):)?(\d{1,2}):(\d{2})\]\s*/;

/** Editable text: paragraphs separated by a blank line, each starting with "[m:ss] " when it has a time. */
export const transcriptText = (paras: Paragraph[]) =>
  paras.map((p) => (p.start === undefined ? p.text : `[${formatTime(p.start)}] ${p.text}`)).join('\n\n');

/** Inverse of transcriptText, tolerant of hand edits: missing or deleted stamps just mean no time. */
export function parseTranscript(text: string): Paragraph[] {
  return text.replace(/\r/g, '').split(/\n\s*\n/).map((block) => {
    const t = block.replace(/\s*\n\s*/g, ' ').trim();
    const m = STAMP.exec(t);
    return m ? { start: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), text: t.slice(m[0].length).trim() } : { text: t };
  }).filter((p) => p.text);
}

/** compose.ts blocks: optional title, then one paragraph per transcript paragraph, its time as a mono prefix. */
export function transcriptBlocks(paras: Paragraph[], o: { title?: string; timestamps: boolean }): Block[] {
  const blocks: Block[] = o.title ? [{ kind: 'h1', runs: [{ text: o.title, style: 'reg' }] }] : [];
  for (const p of paras) {
    blocks.push({ kind: 'p', runs: o.timestamps && p.start !== undefined ? [{ text: `${formatTime(p.start)}  `, style: 'mono' }, { text: p.text, style: 'reg' }] : [{ text: p.text, style: 'reg' }] });
  }
  return blocks;
}
