// Text hidden by a finger: which lines to ask about, how to write the answer back into the page, and the prompt for a suggestion.
// The pure parts have no DOM, so they run under node:test; paintHidden alone needs a canvas. tests/hiddenText.test.ts
import type { Img } from './filters.ts';
import type { Box, HandRegion } from './shadowClean.ts';
import type { Msg } from './llm.ts';

/** One covered line of text: the width of the removed hand across one row of text. */
export interface HiddenItem { id: number; box: Box }

/** Every text row a removed hand sat on, top to bottom, left to right, numbered from 1. */
export function hiddenItems(regions: HandRegion[]): HiddenItem[] {
  const all = regions.filter((r) => r.text).flatMap((r) => r.lines.map((l) => ({ x: r.box.x, y: l.y, w: r.box.w, h: l.h })));
  return all.sort((a, b) => a.y - b.y || a.x - b.x).map((box, i) => ({ id: i + 1, box }));
}

// Helvetica-like proportions: ascender 0.72 + descender 0.21 em make up the ink rows of a normal line.
const INK_EM = 0.93, ASCENT_EM = 0.72;
/** Font size and baseline for text in `box`, from the height of the ink rows measured beside it. */
export const planText = (box: Box) => { const size = Math.max(8, box.h / INK_EM); return { size, baseline: box.y + (box.h / INK_EM) * ASCENT_EM }; };

/** Ink colour of the neighbouring text: the mean of the darkest 15% of pixels on the line to the left and right of `box`. */
export function inkColour({ data, width: w, height: h }: Img, box: Box): [number, number, number] {
  const m = Math.max(20, Math.round(w * 0.12)), spans = [[Math.max(0, box.x - m), box.x], [box.x + box.w, Math.min(w, box.x + box.w + m)]];
  const px: { l: number; o: number }[] = [];
  for (const [a, b] of spans) for (let y = Math.max(0, box.y); y < Math.min(h, box.y + box.h); y++) for (let x = a; x < b; x++) {
    const o = (y * w + x) * 4;
    px.push({ l: 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2], o });
  }
  if (!px.length) return [28, 28, 31];
  const dark = px.sort((p, q) => p.l - q.l).slice(0, Math.max(1, Math.floor(px.length * 0.15)));
  return [0, 1, 2].map((c) => Math.round(dark.reduce((s, p) => s + data[p.o + c], 0) / dark.length)) as [number, number, number];
}

/** About how many characters fit in the gap, for the model and for the length of an answer. */
export const gapChars = (box: Box) => Math.max(3, Math.round(box.w / (planText(box).size * 0.5)));

export const SUGGEST_SYSTEM = 'You complete a sentence in a document where some words are hidden. Reply with only the missing words, without quotes or explanation. If the surrounding text gives no clue, reply with nothing.';

/** The prompt: only the text before and after the gap leaves nothing else to go on, so the model cannot invent the page. */
export function suggestMessages(before: string, after: string, chars: number): Msg[] {
  // OCR text is untrusted: control and format characters (bidi overrides) and double quotes could break out of the quoted slot
  const tidy = (t: string) => t.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/["\u201c\u201d]/g, "'").replace(/\s+/g, ' ').trim();
  return [
    { role: 'system', content: SUGGEST_SYSTEM },
    { role: 'user', content: `Text before the gap: "${tidy(before)}"\nText after the gap: "${tidy(after)}"\nThe gap holds about ${chars} characters. Reply with the missing words only.` },
  ];
}

/** A model answer as one editable line: no thinking block, quotes, markdown or "Missing words:" label, and no more than the gap can hold (plus a little slack). */
export function cleanSuggestion(out: string, chars: number): string {
  let t = out.replace(/<think>[\s\S]*?<\/think>/g, '').split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  t = t.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/^(?:the )?(?:missing )?(?:words?|text)\s*:\s*/i, '').replace(/[*_`]/g, '').replace(/^["“'‘]+|["”'’]+$/g, '').trim();
  if (t.length <= chars * 1.6) return t;
  return t.slice(0, Math.floor(chars * 1.6)).replace(/\s+\S*$/, '');
}

/** Pages waiting for review are kept as PNG, not as raw pixels (a 300 DPI page is ~35 MB of RGBA). */
export const MAX_HELD = 20;
export const TOO_MANY_HELD = `More than ${MAX_HELD} pages have text under a finger. Clean fewer pages at a time, or retake the photos without the hand over the page.`;
export const pngOf = (img: Img) => new Promise<Blob>((resolve, reject) => {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  c.toBlob((b) => { c.width = c.height = 0; if (b) resolve(b); else reject(new Error('Could not hold the page for review.')); }, 'image/png');
});
export async function imgOf(png: Blob): Promise<Img> {
  const bmp = await createImageBitmap(png), c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0); bmp.close();
  const out = g.getImageData(0, 0, c.width, c.height);
  c.width = c.height = 0;
  return { data: out.data, width: out.width, height: out.height };
}

const FONT = 'Helvetica, Arial, "Liberation Sans", sans-serif';
/** Draws each typed line into its box on a copy of the page, in the neighbours' ink colour; a line wider than the gap is condensed (down to 70%), never spread into the next line. */
export function paintHidden(img: Img, entries: { box: Box; text: string }[]): Img {
  const typed = entries.filter((e) => e.text.trim());
  if (!typed.length) return img;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d')!;
  g.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  for (const { box, text } of typed) {
    const { size, baseline } = planText(box), [r, gr, b] = inkColour(img, box), t = text.trim();
    g.save(); g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip(); // a long line never leaves its gap
    g.font = `${size}px ${FONT}`; g.fillStyle = `rgb(${r},${gr},${b})`; g.textBaseline = 'alphabetic';
    const k = Math.max(0.7, Math.min(1, box.w / Math.max(1, g.measureText(t).width)));
    g.translate(box.x, baseline); g.scale(k, 1); g.fillText(t, 0, 0); g.restore();
  }
  const out = g.getImageData(0, 0, c.width, c.height);
  c.width = c.height = 0;
  return { data: out.data, width: out.width, height: out.height };
}
