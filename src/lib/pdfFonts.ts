// Font model for in-place text editing: decode show-operator bytes to Unicode + widths, and re-encode new text
// with the page's *existing* font resource (Encoding/Differences, ToUnicode reversed, Widths/W). Pure: no DOM.
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  StandardFontEmbedder,
  StandardFonts,
  decodePDFRawStream,
  type PDFContext,
  type PDFObject,
} from '@cantoo/pdf-lib';

import { parseContent, type PdfStr, type PdfValue } from './pdfContent.ts';

export interface FontGlyph {
  bytes: Uint8Array;
  code: number;
  unicode: string;
  /** glyph-space advance in 1/1000 em (already through FontMatrix for Type3) */
  width: number;
  /** horizontal placement offset from shaping (GPOS), 1/1000 em */
  xOffset?: number;
}

export type FontProgramKind = 'FontFile' | 'FontFile2' | 'FontFile3' | null;

/** What the embedded font program itself says about a code (e.g. read from pdf.js's converted font). */
export interface FontProgramProbe {
  /** does the program have a real glyph for this code? undefined = unknown */
  has(code: number): boolean | undefined;
  /** the program's own glyph name for this code (CFF charset / post table), if it has one */
  glyphName?(code: number): string | undefined;
}

export interface PdfFontModel {
  id: string;
  subtype: string;
  baseFont: string;
  /** "Calibri Bold" for "ABCDEF+Calibri-Bold" */
  displayName: string;
  subset: boolean;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
  twoByte: boolean;
  program: FontProgramKind;
  ascent: number;
  descent: number;
  capHeight: number;
  italicAngle: number;
  /** why text in this font can't be edited natively (decoding impossible), if so */
  unsupported?: string;
  decode(bytes: Uint8Array): FontGlyph[];
  /** Encode one character with this font, or null if the font has no glyph for it. */
  encodeChar(ch: string): FontGlyph | null;
  /** every code the font maps to Unicode, for building look-alike fonts */
  codes(): FontGlyph[];
}

// ---------- glyph names → Unicode (compact AGL subset + derivations) ----------

const ASCII_NAMES = (
  'space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma ' +
  'hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at ' +
  'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave ' +
  'a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde'
).split(' ');
const LATIN1_NAMES = (
  'nbspace exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft ' +
  'logicalnot sfthyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered ' +
  'cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown Agrave Aacute Acircumflex ' +
  'Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde ' +
  'Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls ' +
  'agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute ' +
  'icircumflex idieresis eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex ' +
  'udieresis yacute thorn ydieresis'
).split(' ');
// WinAnsi 0x80–0x9F ('' = undefined code)
const WIN_HIGH_NAMES = (
  'Euro  quotesinglbase florin quotedblbase ellipsis dagger daggerdbl circumflex perthousand Scaron guilsinglleft OE  ' +
  'Zcaron   quoteleft quoteright quotedblleft quotedblright bullet endash emdash tilde trademark scaron guilsinglright oe  ' +
  'zcaron Ydieresis'
).split(' ');
const EXTRA_NAMES: Record<string, string> = {
  fi: 'ﬁ', fl: 'ﬂ', ff: 'ﬀ', ffi: 'ﬃ', ffl: 'ﬄ', dotlessi: 'ı', Lslash: 'Ł',
  lslash: 'ł', minus: '−', fraction: '⁄', ring: '˚', caron: 'ˇ', breve: '˘',
  dotaccent: '˙', hungarumlaut: '˝', ogonek: '˛', quotesingle: "'", grave: '`', space: ' ',
  nbspace: ' ', sfthyphen: '­', bullet: '•', Delta: '∆', Omega: 'Ω', mu: 'µ',
  periodcentered: '·', middot: '·', apostrophe: "'", nonbreakingspace: ' ', hyphenminus: '-',
};
const ACCENTS: Record<string, string> = {
  acute: '́', grave: '̀', circumflex: '̂', dieresis: '̈', tilde: '̃', ring: '̊',
  cedilla: '̧', caron: '̌', macron: '̄', breve: '̆', ogonek: '̨', dotaccent: '̇',
  hungarumlaut: '̋', commaaccent: '̦',
};

// Unicode for WinAnsi 0x80–0x9F and MacRoman 0x80–0xFF ('\0' = unused code); TextDecoder labels differ across runtimes
const WIN_HIGH = '€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ';
const MAC_HIGH =
  'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';

const NAME_TO_UNI = new Map<string, string>();
ASCII_NAMES.forEach((n, i) => NAME_TO_UNI.set(n, String.fromCharCode(32 + i)));
LATIN1_NAMES.forEach((n, i) => NAME_TO_UNI.set(n, String.fromCharCode(0xa0 + i)));
WIN_HIGH_NAMES.forEach((n, i) => n && NAME_TO_UNI.set(n, WIN_HIGH[i]));
Object.entries(EXTRA_NAMES).forEach(([n, u]) => NAME_TO_UNI.set(n, u));

/** Unicode for a glyph name, or '' when unknown (e.g. "g37" in an unencoded subset). */
export function glyphNameToUnicode(name: string): string {
  const direct = NAME_TO_UNI.get(name);
  if (direct) return direct;
  let m = /^uni([0-9A-Fa-f]{4})+$/.exec(name);
  if (m) return String.fromCharCode(...(name.slice(3).match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) return String.fromCodePoint(parseInt(m[1], 16));
  if (name.includes('_')) {
    const parts = name.split('_').map(glyphNameToUnicode);
    return parts.every(Boolean) ? parts.join('') : '';
  }
  const dot = name.indexOf('.');
  if (dot > 0) return glyphNameToUnicode(name.slice(0, dot));
  m = /^([A-Za-z]+?)(acute|grave|circumflex|dieresis|tilde|ring|cedilla|caron|macron|breve|ogonek|dotaccent|hungarumlaut|commaaccent)$/.exec(name);
  if (m) {
    const base = glyphNameToUnicode(m[1]);
    if (base.length === 1) return (base + ACCENTS[m[2]]).normalize('NFC');
  }
  return '';
}

// glyph names for the base encodings, by code (used for standard-14 widths and Differences fallbacks)
const STD_HIGH: Record<number, string> = {
  0xa1: 'exclamdown', 0xa2: 'cent', 0xa3: 'sterling', 0xa4: 'fraction', 0xa5: 'yen', 0xa6: 'florin', 0xa7: 'section',
  0xa8: 'currency', 0xa9: 'quotesingle', 0xaa: 'quotedblleft', 0xab: 'guillemotleft', 0xac: 'guilsinglleft',
  0xad: 'guilsinglright', 0xae: 'fi', 0xaf: 'fl', 0xb1: 'endash', 0xb2: 'dagger', 0xb3: 'daggerdbl', 0xb4: 'periodcentered',
  0xb6: 'paragraph', 0xb7: 'bullet', 0xb8: 'quotesinglbase', 0xb9: 'quotedblbase', 0xba: 'quotedblright',
  0xbb: 'guillemotright', 0xbc: 'ellipsis', 0xbd: 'perthousand', 0xbf: 'questiondown', 0xc1: 'grave', 0xc2: 'acute',
  0xc3: 'circumflex', 0xc4: 'tilde', 0xc5: 'macron', 0xc6: 'breve', 0xc7: 'dotaccent', 0xc8: 'dieresis', 0xca: 'ring',
  0xcb: 'cedilla', 0xcd: 'hungarumlaut', 0xce: 'ogonek', 0xcf: 'caron', 0xd0: 'emdash', 0xe1: 'AE', 0xe3: 'ordfeminine',
  0xe8: 'Lslash', 0xe9: 'Oslash', 0xea: 'OE', 0xeb: 'ordmasculine', 0xf1: 'ae', 0xf5: 'dotlessi', 0xf8: 'lslash',
  0xf9: 'oslash', 0xfa: 'oe', 0xfb: 'germandbls',
};
const UNI_TO_NAME = new Map<string, string>();
NAME_TO_UNI.forEach((u, n) => { if (!UNI_TO_NAME.has(u)) UNI_TO_NAME.set(u, n); });
UNI_TO_NAME.set("'", 'quotesingle');
UNI_TO_NAME.set('-', 'hyphen');

type BaseEncoding = 'WinAnsiEncoding' | 'MacRomanEncoding' | 'StandardEncoding' | 'none';

/** Glyph name for `code` in a base encoding ('' if the code is unused). */
function baseGlyphName(enc: BaseEncoding, code: number): string {
  if (enc === 'none') return '';
  if (enc === 'StandardEncoding') {
    if (code === 0x27) return 'quoteright';
    if (code === 0x60) return 'quoteleft';
    if (code >= 32 && code <= 126) return ASCII_NAMES[code - 32];
    return STD_HIGH[code] ?? '';
  }
  if (code >= 32 && code <= 126) return ASCII_NAMES[code - 32];
  if (code < 0x80) return '';
  if (enc === 'WinAnsiEncoding') return code < 0xa0 ? WIN_HIGH_NAMES[code - 0x80] ?? '' : LATIN1_NAMES[code - 0xa0];
  return UNI_TO_NAME.get(MAC_HIGH[code - 0x80]) ?? '';
}

// ---------- pdf-lib object helpers ----------

const lookup = (ctx: PDFContext, obj: PDFObject | undefined): PDFObject | undefined =>
  obj instanceof PDFRef ? ctx.lookup(obj) : obj;
const dictOf = (ctx: PDFContext, d: PDFDict | undefined, key: string) => {
  const v = d && lookup(ctx, d.get(PDFName.of(key)));
  return v instanceof PDFDict ? v : undefined;
};
const numOf = (ctx: PDFContext, d: PDFDict | undefined, key: string) => {
  const v = d && lookup(ctx, d.get(PDFName.of(key)));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
};
const nameOf = (ctx: PDFContext, d: PDFDict | undefined, key: string) => {
  const v = d && lookup(ctx, d.get(PDFName.of(key)));
  return v instanceof PDFName ? v.decodeText() : undefined;
};
const arrOf = (ctx: PDFContext, d: PDFDict | undefined, key: string) => {
  const v = d && lookup(ctx, d.get(PDFName.of(key)));
  return v instanceof PDFArray ? v : undefined;
};
const arrNums = (ctx: PDFContext, a: PDFArray | undefined): (number | PDFArray | string | undefined)[] =>
  a
    ? a.asArray().map((x) => {
        const v = lookup(ctx, x);
        return v instanceof PDFNumber ? v.asNumber() : v instanceof PDFArray ? v : v instanceof PDFName ? v.decodeText() : undefined;
      })
    : [];

/** Decoded bytes of a stream object (any filter pdf-lib supports). */
export function streamBytes(stream: PDFObject | undefined): Uint8Array | undefined {
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  const s = stream as { getUnencodedContents?: () => Uint8Array } | undefined;
  if (s && typeof s.getUnencodedContents === 'function') return s.getUnencodedContents();
  if (stream instanceof PDFStream) return stream.getContents();
  return undefined;
}

// ---------- ToUnicode CMaps ----------

const utf16 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
  if (b.length % 2) s += String.fromCharCode(b[b.length - 1]);
  return s;
};
const codeOf = (b: Uint8Array) => b.reduce((n, x) => n * 256 + x, 0);
const isStr = (v: PdfValue): v is PdfStr => !!v && typeof v === 'object' && !Array.isArray(v) && v.type === 'string';

/** code → Unicode plus the code byte length declared by the codespace ranges. */
export function parseToUnicodeCMap(bytes: Uint8Array): { map: Map<number, string>; codeBytes: number } {
  const map = new Map<number, string>();
  let codeBytes = 0;
  for (const op of parseContent(bytes)) {
    const a = op.args;
    if (op.op === 'endcodespacerange') {
      for (const v of a) if (isStr(v)) codeBytes = Math.max(codeBytes, v.bytes.length);
    } else if (op.op === 'endbfchar') {
      for (let i = 0; i + 1 < a.length; i += 2) {
        const src = a[i], dst = a[i + 1];
        if (isStr(src) && isStr(dst)) map.set(codeOf(src.bytes), utf16(dst.bytes));
      }
    } else if (op.op === 'endbfrange') {
      for (let i = 0; i + 2 < a.length; i += 3) {
        const lo = a[i], hi = a[i + 1], dst = a[i + 2];
        if (!isStr(lo) || !isStr(hi)) continue;
        const from = codeOf(lo.bytes), to = Math.min(codeOf(hi.bytes), from + 0xffff);
        if (Array.isArray(dst)) dst.forEach((d, k) => isStr(d) && from + k <= to && map.set(from + k, utf16(d.bytes)));
        else if (isStr(dst)) {
          const base = Uint8Array.from(dst.bytes);
          for (let c = from; c <= to; c++) {
            map.set(c, utf16(base));
            // the last byte increments (spec); carry into the previous byte for robustness
            for (let k = base.length - 1; k >= 0; k--) { base[k] = (base[k] + 1) & 0xff; if (base[k]) break; }
          }
        }
      }
    }
  }
  return { map, codeBytes: codeBytes || 1 };
}

// ---------- names, styles ----------

export function cleanFontName(baseFont: string): string {
  const noTag = baseFont.replace(/^[A-Z]{6}\+/, '');
  return noTag
    .replace(/[-,_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b(PS|MT|PSMT|Std|LT)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim() || baseFont;
}

const STANDARD_ALIASES: [RegExp, StandardFonts, StandardFonts, StandardFonts, StandardFonts][] = [
  [/courier|mono/i, StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
  [/times|roman|serif/i, StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  [/helvetica|arial|sans/i, StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
];

function standardFor(name: string, bold: boolean, italic: boolean): StandardFonts | undefined {
  const clean = name.replace(/^[A-Z]{6}\+/, '');
  if (/^symbol$/i.test(clean)) return StandardFonts.Symbol;
  if (/^zapfdingbats$/i.test(clean)) return StandardFonts.ZapfDingbats;
  const hit = STANDARD_ALIASES.find(([re]) => re.test(clean));
  if (!hit) return undefined;
  return bold && italic ? hit[4] : bold ? hit[2] : italic ? hit[3] : hit[1];
}

// ---------- font model ----------

const nfkc = (s: string) => s.normalize('NFKC');

/**
 * Build the decode/encode model for a font dictionary. `id` identifies the font across pages (its ref).
 * Encoding is glyph-exact: a code is only ever emitted for a character when the glyph it draws *is* that
 * character (by glyph name when the font tells us, else by ToUnicode) and the glyph exists in the program.
 */
export function readPdfFont(ctx: PDFContext, dict: PDFDict, id: string, probe?: FontProgramProbe): PdfFontModel {
  const subtype = nameOf(ctx, dict, 'Subtype') ?? 'Type1';
  const baseFont = nameOf(ctx, dict, 'BaseFont') ?? nameOf(ctx, dict, 'Name') ?? id;
  const descendant = subtype === 'Type0' ? firstDescendant(ctx, dict) : undefined;
  const fd = dictOf(ctx, descendant ?? dict, 'FontDescriptor');
  const flags = numOf(ctx, fd, 'Flags') ?? 0;
  const weight = numOf(ctx, fd, 'FontWeight') ?? 0;
  const italicAngle = numOf(ctx, fd, 'ItalicAngle') ?? 0;
  const bold = /bold|black|heavy|semibold|demi/i.test(baseFont) || weight >= 600 || (flags & (1 << 18)) !== 0;
  const italic = /italic|oblique/i.test(baseFont) || italicAngle !== 0 || (flags & (1 << 6)) !== 0;
  const mono = (flags & 1) !== 0 || /courier|mono|consol|menlo/i.test(baseFont);
  const serif = !mono && ((flags & 2) !== 0 || /times|georgia|garamond|cambria|serif|roman|minion|palatino|baskerville|caslon|book/i.test(baseFont));
  const program: FontProgramKind = fd
    ? (['FontFile', 'FontFile2', 'FontFile3'] as const).find((k) => fd.get(PDFName.of(k))) ?? null
    : null;
  const ascent = numOf(ctx, fd, 'Ascent') ?? 800;
  const descent = numOf(ctx, fd, 'Descent') ?? -200;
  const capHeight = numOf(ctx, fd, 'CapHeight') ?? 700;

  const toUni = (() => {
    const s = lookup(ctx, dict.get(PDFName.of('ToUnicode')));
    const b = s instanceof PDFStream ? streamBytes(s) : undefined;
    return b ? parseToUnicodeCMap(b) : undefined;
  })();

  const common = {
    id, subtype, baseFont, displayName: cleanFontName(baseFont), subset: /^[A-Z]{6}\+/.test(baseFont),
    bold, italic, serif, mono, program, ascent, descent, capHeight, italicAngle,
  };

  if (subtype === 'Type0') {
    const encName = nameOf(ctx, dict, 'Encoding');
    const widths = cidWidths(ctx, descendant);
    const dw = numOf(ctx, descendant, 'DW') ?? 1000;
    const unsupported =
      encName !== 'Identity-H' ? `encoding ${encName ?? 'embedded CMap'} is not supported` :
      !toUni ? 'font has no ToUnicode map' : undefined;
    const uniMap = toUni?.map ?? new Map<number, string>();
    const unicodeOf = (cid: number) => {
      const tu = (uniMap.get(cid) ?? '').normalize('NFC');
      const named = glyphNameToUnicode(probe?.glyphName?.(cid) ?? '');
      return named && nfkc(named) !== nfkc(tu) ? named : tu;
    };
    const glyph = (cid: number): FontGlyph => ({
      bytes: Uint8Array.of(cid >> 8, cid & 0xff), code: cid, unicode: unicodeOf(cid), width: widths.get(cid) ?? dw,
    });
    const rev = new Map<string, number>();
    [...uniMap.keys()].sort((a, b) => a - b).forEach((cid) => {
      const u = unicodeOf(cid);
      // a zero-width glyph that is not a space is almost always absent from a subset
      const known = probe?.has(cid);
      const exists = known !== undefined ? known || /\s/.test(u) : (widths.get(cid) ?? dw) > 0 || /\s/.test(u);
      if (u && !rev.has(u) && exists) rev.set(u, cid);
    });
    return {
      ...common, twoByte: true, unsupported,
      decode: (b) => Array.from({ length: b.length >> 1 }, (_, i) => glyph((b[2 * i] << 8) | b[2 * i + 1])),
      encodeChar: (ch) => (rev.has(ch) ? glyph(rev.get(ch)!) : null),
      codes: () => [...uniMap.keys()].map(glyph),
    };
  }

  // simple fonts (Type1, MMType1, TrueType, Type3)
  const isType3 = subtype === 'Type3';
  const fm = isType3 ? arrNums(ctx, arrOf(ctx, dict, 'FontMatrix')) : [];
  const wScale = isType3 && typeof fm[0] === 'number' ? fm[0] * 1000 : 1;
  const firstChar = numOf(ctx, dict, 'FirstChar') ?? 0;
  const widthsArr = arrNums(ctx, arrOf(ctx, dict, 'Widths'));
  const missingWidth = numOf(ctx, fd, 'MissingWidth') ?? 0;
  const symbolic = (flags & 4) !== 0 && (flags & 32) === 0;

  const encObj = lookup(ctx, dict.get(PDFName.of('Encoding')));
  const encDict = encObj instanceof PDFDict ? encObj : undefined;
  const encNameRaw = encObj instanceof PDFName ? encObj.decodeText() : nameOf(ctx, encDict, 'BaseEncoding');
  const std14 = !program ? standardFor(baseFont, bold, italic) : undefined;
  const builtinSymbol = std14 === StandardFonts.Symbol || std14 === StandardFonts.ZapfDingbats;
  const base: BaseEncoding =
    encNameRaw === 'WinAnsiEncoding' || encNameRaw === 'MacRomanEncoding' || encNameRaw === 'StandardEncoding'
      ? encNameRaw
      : isType3 || builtinSymbol || (symbolic && program) ? 'none'
      : subtype === 'TrueType' ? 'WinAnsiEncoding' : 'StandardEncoding';

  const names = new Map<number, string>();
  for (let c = 0; c < 256; c++) { const n = baseGlyphName(base, c); if (n) names.set(c, n); }
  const diffCodes = new Set<number>();
  let cursor = 0;
  for (const v of arrNums(ctx, arrOf(ctx, encDict, 'Differences'))) {
    if (typeof v === 'number') cursor = v;
    else if (typeof v === 'string') { names.set(cursor, v); diffCodes.add(cursor); cursor++; }
  }

  const charProcs = isType3 ? dictOf(ctx, dict, 'CharProcs') : undefined;
  const stdMetrics = std14 ? StandardFontEmbedder.for(std14 as unknown as Parameters<typeof StandardFontEmbedder.for>[0]).font : undefined;
  const widthOf = (code: number): number => {
    const w = widthsArr[code - firstChar];
    if (typeof w === 'number') return w * wScale;
    if (stdMetrics) return stdMetrics.getWidthOfGlyph(names.get(code) ?? '') ?? 0;
    return missingWidth * wScale;
  };
  // Which glyph does a code draw? Glyph names are authoritative except in symbolic TrueType (cmap (3,0) decides).
  const trustNames = subtype !== 'TrueType' || !symbolic || !program;
  const glyphNameFor = (code: number) =>
    probe?.glyphName?.(code) || (trustNames && (diffCodes.has(code) || base !== 'none') ? names.get(code) ?? '' : '');
  const unicodeOf = (code: number) => {
    const tu = (toUni?.map.get(code) ?? '').normalize('NFC');
    const named = glyphNameToUnicode(glyphNameFor(code)).normalize('NFC');
    // a ToUnicode that disagrees with the glyph's own name is wrong for editing: we edit what is drawn
    return named && tu && nfkc(named) === nfkc(tu) ? tu : named || tu;
  };
  const present = (code: number): boolean => {
    const u = unicodeOf(code);
    if (!u) return false;
    const known = probe?.has(code);
    if (known !== undefined) return known || /\s/.test(u); // a space has no outline
    if (isType3) return !!charProcs?.get(PDFName.of(names.get(code) ?? ''));
    if (!program) return !builtinSymbol || !!toUni?.map.has(code); // viewer supplies every glyph of a non-embedded font
    if (toUni && toUni.map.size && !toUni.map.has(code)) return false;
    if (common.subset && diffCodes.size && !diffCodes.has(code) && !toUni) return false;
    return widthOf(code) > 0 || /\s/.test(u);
  };
  const glyph = (code: number): FontGlyph => ({ bytes: Uint8Array.of(code), code, unicode: unicodeOf(code), width: widthOf(code) });
  // prefer codes whose glyph name is exactly the character, then ToUnicode-only codes, then variants (".sc", ".alt")
  const rank = (c: number) => {
    const n = glyphNameFor(c);
    return !n ? 1 : n.includes('.') ? 2 : 0;
  };
  const rev = new Map<string, number>();
  for (let c = 0; c < 256; c++) {
    const u = unicodeOf(c);
    if (!u || !present(c)) continue;
    const prev = rev.get(u);
    if (prev === undefined || rank(c) < rank(prev)) rev.set(u, c);
  }
  const unsupported = builtinSymbol && !toUni ? 'symbol font without a Unicode map' : rev.size === 0 ? 'font has no Unicode mapping' : undefined;
  return {
    ...common, twoByte: false, unsupported,
    decode: (b) => Array.from(b, glyph),
    encodeChar: (ch) => (rev.has(ch) ? glyph(rev.get(ch)!) : null),
    codes: () => [...rev.values()].map(glyph),
  };
}

function firstDescendant(ctx: PDFContext, dict: PDFDict): PDFDict | undefined {
  const arr = arrOf(ctx, dict, 'DescendantFonts');
  const d = arr && lookup(ctx, arr.get(0));
  return d instanceof PDFDict ? d : undefined;
}

/** CID → width from a CIDFont /W array (`c [w…]` and `cFirst cLast w` forms). */
function cidWidths(ctx: PDFContext, cidFont: PDFDict | undefined): Map<number, number> {
  const out = new Map<number, number>();
  const w = arrNums(ctx, arrOf(ctx, cidFont, 'W'));
  for (let i = 0; i < w.length; ) {
    const first = w[i];
    const next = w[i + 1];
    if (typeof first !== 'number') { i++; continue; }
    if (next instanceof PDFArray) {
      arrNums(ctx, next).forEach((x, k) => typeof x === 'number' && out.set(first + k, x));
      i += 2;
    } else if (typeof next === 'number' && typeof w[i + 2] === 'number') {
      for (let c = first; c <= next && c - first < 0x10000; c++) out.set(c, w[i + 2] as number);
      i += 3;
    } else i++;
  }
  return out;
}
