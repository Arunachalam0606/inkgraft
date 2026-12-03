// PDF content-stream lexer/parser (ISO 32000-1 §7.2, §7.8.2). Pure: no DOM, no pdf-lib.
// Every operation keeps its byte range so callers can splice the stream in place.

export interface PdfName { type: 'name'; name: string }
export interface PdfStr { type: 'string'; bytes: Uint8Array; hex: boolean }
export interface PdfDictValue { type: 'dict'; entries: Map<string, PdfValue> }
export type PdfValue = number | boolean | null | PdfName | PdfStr | PdfDictValue | PdfValue[];

export interface ContentOp {
  op: string;
  args: PdfValue[];
  /** byte offset of the first operand (or of the operator when it has none) */
  start: number;
  /** byte offset just past the operator keyword (past `EI` for inline images) */
  end: number;
}

const isWhite = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00;
const isDelim = (c: number) =>
  c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x2f || c === 0x25;
const hexVal = (c: number) =>
  c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 0x37 : c >= 0x61 && c <= 0x66 ? c - 0x57 : -1;

type Tok =
  | { k: 'value'; v: PdfValue; start: number }
  | { k: 'op'; op: string; start: number; end: number }
  | { k: 'arrOpen' | 'arrClose' | 'dictOpen' | 'dictClose'; start: number };

class Lexer {
  pos = 0;
  readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }

  skipSpace() {
    const b = this.b;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (isWhite(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++;
      } else break;
    }
  }

  next(): Tok | null {
    this.skipSpace();
    const b = this.b;
    if (this.pos >= b.length) return null;
    const start = this.pos;
    const c = b[start];
    if (c === 0x28) return { k: 'value', v: this.literal(), start };
    if (c === 0x3c) {
      if (b[start + 1] === 0x3c) { this.pos += 2; return { k: 'dictOpen', start }; }
      return { k: 'value', v: this.hex(), start };
    }
    if (c === 0x3e && b[start + 1] === 0x3e) { this.pos += 2; return { k: 'dictClose', start }; }
    if (c === 0x5b) { this.pos++; return { k: 'arrOpen', start }; }
    if (c === 0x5d) { this.pos++; return { k: 'arrClose', start }; }
    if (c === 0x2f) return { k: 'value', v: this.name(), start };
    if (isDelim(c)) { this.pos++; return this.next(); } // stray ) > { }: skip like readers do
    while (this.pos < b.length && !isWhite(b[this.pos]) && !isDelim(b[this.pos])) this.pos++;
    const word = String.fromCharCode(...b.subarray(start, this.pos));
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { k: 'value', v: Number(word), start };
    if (/^[+-]{2,}\d/.test(word)) return { k: 'value', v: Number(word.replace(/^[+-]+/, '-')), start }; // "--5" seen in the wild
    if (word === 'true' || word === 'false') return { k: 'value', v: word === 'true', start };
    if (word === 'null') return { k: 'value', v: null, start };
    return { k: 'op', op: word, start, end: this.pos };
  }

  name(): PdfName {
    const b = this.b;
    this.pos++;
    let s = '';
    while (this.pos < b.length && !isWhite(b[this.pos]) && !isDelim(b[this.pos])) {
      const c = b[this.pos];
      if (c === 0x23 && hexVal(b[this.pos + 1]) >= 0 && hexVal(b[this.pos + 2]) >= 0) {
        s += String.fromCharCode(hexVal(b[this.pos + 1]) * 16 + hexVal(b[this.pos + 2]));
        this.pos += 3;
      } else {
        s += String.fromCharCode(c);
        this.pos++;
      }
    }
    return { type: 'name', name: s };
  }

  literal(): PdfStr {
    const b = this.b;
    this.pos++;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 0x5c) {
        const e = b[this.pos++];
        if (e === 0x6e) out.push(0x0a);
        else if (e === 0x72) out.push(0x0d);
        else if (e === 0x74) out.push(0x09);
        else if (e === 0x62) out.push(0x08);
        else if (e === 0x66) out.push(0x0c);
        else if (e === 0x0d) { if (b[this.pos] === 0x0a) this.pos++; } // line continuation
        else if (e === 0x0a) { /* line continuation */ }
        else if (e >= 0x30 && e <= 0x37) {
          let v = e - 0x30;
          for (let i = 0; i < 2 && b[this.pos] >= 0x30 && b[this.pos] <= 0x37; i++) v = v * 8 + (b[this.pos++] - 0x30);
          out.push(v & 0xff);
        } else if (e !== undefined) out.push(e);
      } else if (c === 0x28) { depth++; out.push(c); }
      else if (c === 0x29) { if (--depth === 0) break; out.push(c); }
      else out.push(c);
    }
    return { type: 'string', bytes: Uint8Array.from(out), hex: false };
  }

  hex(): PdfStr {
    const b = this.b;
    this.pos++;
    const out: number[] = [];
    let hi = -1;
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const v = hexVal(b[this.pos++]);
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else { out.push(hi * 16 + v); hi = -1; }
    }
    this.pos++;
    if (hi >= 0) out.push(hi * 16);
    return { type: 'string', bytes: Uint8Array.from(out), hex: true };
  }
}

/** Parse a decoded content stream into operations with their operands and byte ranges. */
export function parseContent(bytes: Uint8Array): ContentOp[] {
  const lx = new Lexer(bytes);
  const ops: ContentOp[] = [];
  let args: PdfValue[] = [];
  let argStart = -1;
  // containers under construction: arrays collect values, dicts collect alternating key/value
  const stack: { kind: 'arr' | 'dict'; items: PdfValue[] }[] = [];

  const push = (v: PdfValue, start: number) => {
    const top = stack[stack.length - 1];
    if (top) top.items.push(v);
    else {
      if (argStart < 0) argStart = start;
      args.push(v);
    }
  };

  for (let t = lx.next(); t; t = lx.next()) {
    if (t.k === 'value') push(t.v, t.start);
    else if (t.k === 'arrOpen' || t.k === 'dictOpen') {
      if (!stack.length && argStart < 0) argStart = t.start;
      stack.push({ kind: t.k === 'arrOpen' ? 'arr' : 'dict', items: [] });
    } else if (t.k === 'arrClose' || t.k === 'dictClose') {
      const top = stack.pop();
      if (!top) continue;
      push(top.kind === 'arr' ? top.items : toDict(top.items), t.start);
    } else if (t.k !== 'op') continue;
    else if (stack.length) {
      // an operator inside [ ] or << >> is malformed; keep it as a name-like value so parsing continues
      stack[stack.length - 1].items.push({ type: 'name', name: t.op });
    } else if (t.op === 'BI') {
      const start = argStart < 0 ? t.start : argStart;
      const end = skipInlineImage(bytes, lx);
      ops.push({ op: 'BI', args: [], start, end });
      args = [];
      argStart = -1;
    } else {
      ops.push({ op: t.op, args, start: argStart < 0 ? t.start : argStart, end: t.end });
      args = [];
      argStart = -1;
    }
  }
  return ops;
}

function toDict(items: PdfValue[]): PdfDictValue {
  const entries = new Map<string, PdfValue>();
  for (let i = 0; i + 1 < items.length; i += 2) {
    const k = items[i];
    if (k && typeof k === 'object' && !Array.isArray(k) && k.type === 'name') entries.set(k.name, items[i + 1]);
  }
  return { type: 'dict', entries };
}

/** Skip `BI <dict> ID <binary> EI`; returns the offset just past `EI`. */
function skipInlineImage(b: Uint8Array, lx: Lexer): number {
  for (let t = lx.next(); t; t = lx.next()) if (t.k === 'op' && t.op === 'ID') break;
  let i = lx.pos + 1; // single white-space byte after ID
  for (; i + 1 < b.length; i++) {
    if (b[i] === 0x45 && b[i + 1] === 0x49 && isWhite(b[i - 1]) && (i + 2 >= b.length || isWhite(b[i + 2]) || isDelim(b[i + 2]))) {
      lx.pos = i + 2;
      return lx.pos;
    }
  }
  lx.pos = b.length;
  return b.length;
}

// ---------- serialisation ----------

/** Compact number for content streams: no exponent, ≤ 5 decimals, no "-0". */
export function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 1e5) / 1e5;
  if (r === 0) return '0';
  return r.toFixed(5).replace(/\.?0+$/, '');
}

export const hexString = (bytes: ArrayLike<number>): string =>
  `<${Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('')}>`;

export function nameToken(name: string): string {
  let s = '/';
  for (const ch of name) {
    const c = ch.charCodeAt(0);
    s += c < 0x21 || c > 0x7e || c === 0x23 || isDelim(c) ? `#${c.toString(16).padStart(2, '0')}` : ch;
  }
  return s;
}

/** Serialise an operand back to content-stream syntax (strings always as hex). */
export function serializeValue(v: PdfValue): string {
  if (v === null) return 'null';
  if (typeof v === 'number') return fmtNum(v);
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map(serializeValue).join(' ')}]`;
  if (v.type === 'name') return nameToken(v.name);
  if (v.type === 'string') return hexString(v.bytes);
  return `<<${[...v.entries].map(([k, x]) => `${nameToken(k)} ${serializeValue(x)}`).join(' ')}>>`;
}

export const serializeOp = (op: string, args: PdfValue[]) => [...args.map(serializeValue), op].join(' ');

export const latin1 = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
