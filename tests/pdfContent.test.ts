import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fmtNum, latin1, parseContent, serializeOp, type PdfStr } from '../src/lib/pdfContent.ts';

const str = (v: unknown) => new TextDecoder('latin1').decode((v as PdfStr).bytes);

test('parseContent tokenises operators, operands and byte ranges', () => {
  const src = 'q 1 0 0 1 72 700 cm BT /F1 12 Tf 10 20 Td (Hello) Tj ET Q';
  const ops = parseContent(latin1(src));
  assert.deepEqual(ops.map((o) => o.op), ['q', 'cm', 'BT', 'Tf', 'Td', 'Tj', 'ET', 'Q']);
  const tf = ops[3];
  assert.deepEqual(tf.args, [{ type: 'name', name: 'F1' }, 12]);
  assert.equal(src.slice(tf.start, tf.end), '/F1 12 Tf');
  const tj = ops[5];
  assert.equal(str(tj.args[0]), 'Hello');
  assert.equal(src.slice(tj.start, tj.end), '(Hello) Tj');
});

test('literal strings handle escapes, octal, nesting and line continuations', () => {
  const ops = parseContent(latin1('(a\\(b\\)c (nested) \\101\\n\\\\ x\\\ny) Tj'));
  assert.equal(str(ops[0].args[0]), 'a(b)c (nested) A\n\\ xy');
});

test('hex strings, TJ arrays with kerning, names with #escapes, dicts and comments', () => {
  const src = '% comment line\n[<48 65>-120(llo)250.5<6>] TJ /A#20B 1 Tf /Span <</MCID 3 /Alt (x)>> BDC EMC';
  const ops = parseContent(latin1(src));
  assert.deepEqual(ops.map((o) => o.op), ['TJ', 'Tf', 'BDC', 'EMC']);
  const arr = ops[0].args[0] as unknown[];
  assert.equal(arr.length, 5);
  assert.equal(str(arr[0]), 'He');
  assert.equal(arr[1], -120);
  assert.equal(arr[3], 250.5);
  assert.deepEqual([...(arr[4] as PdfStr).bytes], [0x60]); // odd hex digit count pads with 0
  assert.equal(src.slice(ops[0].start, ops[0].end), '[<48 65>-120(llo)250.5<6>] TJ');
  assert.deepEqual(ops[1].args[0], { type: 'name', name: 'A B' });
  const dict = ops[2].args[1] as { entries: Map<string, unknown> };
  assert.equal(dict.entries.get('MCID'), 3);
});

test('inline images are skipped as one BI operation', () => {
  const src = 'BT (a) Tj ET BI /W 2 /H 1 /BPC 8 /CS /G ID \x00EI\xff EI Q';
  const ops = parseContent(latin1(src));
  assert.deepEqual(ops.map((o) => o.op), ['BT', 'Tj', 'ET', 'BI', 'Q']);
  assert.ok(src.slice(ops[3].start, ops[3].end).endsWith('EI'));
});

test('quote operators and numbers serialise back compactly', () => {
  const ops = parseContent(latin1('1.5 0.25 (x) " -0 .5 -.25 Td'));
  assert.equal(ops[0].op, '"');
  assert.deepEqual(ops[0].args.slice(0, 2), [1.5, 0.25]);
  assert.deepEqual(ops[1].args, [-0, 0.5, -0.25]);
  assert.equal(fmtNum(-0.000001), '0');
  assert.equal(fmtNum(12.3456789), '12.34568');
  assert.equal(fmtNum(-250), '-250');
  assert.equal(serializeOp('Tf', [{ type: 'name', name: 'F 1' }, 9]), '/F#201 9 Tf');
});
