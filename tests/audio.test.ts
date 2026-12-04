import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSegments, downmix, findPauses, formatTime, parseTranscript, planWindows, RATE, resample, toMono16k, toParagraphs, toSegments, transcriptBlocks, transcriptText } from '../src/lib/audio.ts';
import { render } from '../src/lib/compose.ts';

const tone = (sec: number, rate = RATE, amp = 0.5, hz = 220) => Float32Array.from({ length: Math.round(sec * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));

test('downmix averages channels; mono passes through', () => {
  assert.deepEqual([...downmix([Float32Array.of(1, 0, 0.5), Float32Array.of(0, 1, 0.5)])], [0.5, 0.5, 0.5]);
  const m = Float32Array.of(1, 2);
  assert.equal(downmix([m]), m);
});

test('resample keeps duration and level, and is a no-op at 16 kHz', () => {
  const src = tone(2, 48000, 0.5, 200);
  const out = resample(src, 48000);
  assert.equal(out.length, 32000);
  const peak = Math.max(...out.map(Math.abs));
  assert.ok(peak > 0.45 && peak <= 0.5, `peak ${peak}`);
  assert.equal(resample(out, RATE), out);
  assert.equal(resample(Float32Array.of(0, 1), 8000).length, 4); // upsampling interpolates
  assert.deepEqual([...resample(Float32Array.of(0, 1), 8000)], [0, 0.5, 1, 1]);
  assert.equal(toMono16k([src, src], 48000).length, 32000);
  assert.equal(resample(Float32Array.from({ length: 44100 }, () => 1), 44100).length, 16000);
});

test('planWindows covers the audio, stays ≤ 30 s, and cuts in the quiet gap', () => {
  // 25 s speech, 1 s silence, 20 s speech: the first cut must land inside the silence (25–26 s), not at 30 s.
  const a = new Float32Array(46 * RATE);
  a.set(tone(25), 0);
  a.set(tone(20), 26 * RATE);
  const w = planWindows(a);
  assert.equal(w[0].start, 0);
  assert.equal(w.at(-1)!.end, a.length);
  for (let i = 1; i < w.length; i++) assert.equal(w[i].start, w[i - 1].end);
  for (const x of w) assert.ok(x.end - x.start <= 30 * RATE);
  assert.ok(w[0].end >= 25 * RATE && w[0].end <= 26 * RATE, `cut at ${w[0].end / RATE}s`);
  assert.ok(w.every((x) => !x.silent));
  assert.deepEqual(planWindows(new Float32Array(5 * RATE)).map((x) => x.silent), [true]);
  assert.deepEqual(planWindows(new Float32Array(0)), []);
});

test('toSegments offsets times and closes open ends; cleanSegments drops loops and tags', () => {
  const s = toSegments([{ timestamp: [0, 4.2], text: ' Hello there. ' }, { timestamp: [4.2, null], text: 'And more' }, { timestamp: [5, 6], text: '  ' }], 60, 30);
  assert.deepEqual(s, [{ start: 60, end: 64.2, text: 'Hello there.' }, { start: 64.2, end: 90, text: 'And more' }]);
  const c = cleanSegments([{ start: 0, end: 1, text: 'Hi.' }, { start: 1, end: 2, text: 'Hi.' }, { start: 2, end: 3, text: '[Music]' }, { start: 3, end: 4, text: '...' }, { start: 4, end: 5, text: 'Bye.' }]);
  assert.deepEqual(c.map((x) => x.text), ['Hi.', 'Bye.']);
});

test('toParagraphs splits on pauses and long runs at sentence ends', () => {
  const segs = [
    { start: 0, end: 3, text: 'One.' }, { start: 3, end: 6, text: 'Two.' },
    { start: 10, end: 12, text: 'After a pause.' },
    { start: 12, end: 14, text: 'x'.repeat(30) + '.' }, { start: 14, end: 16, text: 'Next.' },
  ];
  const p = toParagraphs(segs, { maxChars: 40 });
  assert.deepEqual(p.map((x) => x.start), [0, 10, 14]);
  assert.equal(p[0].text, 'One. Two.');
});

test('findPauses finds speaker pauses; toParagraphs breaks on them even when timestamps run on', () => {
  const a = new Float32Array(20 * RATE);
  a.set(tone(8), 0); // speech 0-8 s, pause 8-10.5 s (mid 9.25), speech 10.5-20 s with a 0.3 s breath at 15 s
  a.set(tone(4.5), Math.round(10.5 * RATE));
  a.set(tone(4.7), Math.round(15.3 * RATE));
  const pauses = findPauses(a);
  assert.equal(pauses.length, 1);
  assert.ok(Math.abs(pauses[0] - 9.25) < 0.05, `pause at ${pauses[0]}`);
  const segs = [{ start: 0, end: 4, text: 'One.' }, { start: 4, end: 9.6, text: 'Two.' }, { start: 9.6, end: 15, text: 'Three.' }, { start: 15, end: 20, text: 'Four.' }];
  assert.deepEqual(toParagraphs(segs, { pauses }).map((x) => x.text), ['One. Two.', 'Three. Four.']);
  assert.deepEqual(toParagraphs(segs).map((x) => x.text), ['One. Two. Three. Four.']);
});

test('formatTime', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(75.9), '1:15');
  assert.equal(formatTime(3725), '1:02:05');
});

test('transcript text round-trips and tolerates edits', () => {
  const paras = [{ start: 0, text: 'Hello world.' }, { start: 3725, text: 'Later on.' }, { text: 'No time.' }];
  const txt = transcriptText(paras);
  assert.equal(txt, '[0:00] Hello world.\n\n[1:02:05] Later on.\n\nNo time.');
  assert.deepEqual(parseTranscript(txt), paras);
  assert.deepEqual(parseTranscript('[1:05] Edited\nacross lines.\n\n\n\nnew para'), [{ start: 65, text: 'Edited across lines.' }, { text: 'new para' }]);
});

test('transcriptBlocks renders a selectable-text PDF with optional timestamps', async () => {
  const paras = [{ start: 5, text: 'First paragraph of the talk.' }, { text: 'Second one.' }];
  const withTimes = transcriptBlocks(paras, { title: 'Talk', timestamps: true });
  assert.equal(withTimes[0].kind, 'h1');
  assert.deepEqual(withTimes[1], { kind: 'p', runs: [{ text: '0:05  ', style: 'mono' }, { text: 'First paragraph of the talk.', style: 'reg' }] });
  assert.deepEqual(transcriptBlocks(paras, { timestamps: false })[0], { kind: 'p', runs: [{ text: 'First paragraph of the talk.', style: 'reg' }] });
  const pdf = await render(withTimes, { title: 'Talk' });
  assert.equal(new TextDecoder('latin1').decode(pdf.slice(0, 5)), '%PDF-');
});
