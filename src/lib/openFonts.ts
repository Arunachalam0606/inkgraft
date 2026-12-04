// The open-licence fonts inkgraft self-hosts (copied from @fontsource packages by scripts/vendor.mjs).
// One list drives the Edit PDF font picker, metric-compatible substitutes and look-alike donors.

export type FontCategory = 'serif' | 'sans' | 'mono' | 'handwriting';
export type FontStyleKey = 'regular' | 'bold' | 'italic';

export interface OpenFont {
  family: string;
  /** @fontsource package slug, also the file-name prefix */
  slug: string;
  licence: 'OFL-1.1' | 'Apache-2.0';
  category: FontCategory;
  styles: FontStyleKey[];
  /** PDF font names this family is metric-compatible with (same advance widths) */
  metricAliases?: RegExp;
  /** PDF font names that *are* this family (a subset of it embedded in the PDF) */
  names: RegExp;
  /** @fontsource subsets shipped, in lookup order (default Latin + Latin Extended) */
  subsets?: string[];
  /** characters this family exists for (it is offered first when the text needs them) */
  script?: RegExp;
}

const ALL: FontStyleKey[] = ['regular', 'bold', 'italic'];
// Noto Sans/Serif carry the non-Latin scripts the Latin-only families can't draw
const NOTO_SUBSETS = ['latin', 'latin-ext', 'greek', 'cyrillic', 'vietnamese'];

export const OPEN_FONTS: OpenFont[] = [
  { family: 'Arimo', slug: 'arimo', licence: 'OFL-1.1', category: 'sans', styles: ALL, names: /arimo/i,
    metricAliases: /arial|helvetica|liberation ?sans|nimbus ?sans/i },
  { family: 'Tinos', slug: 'tinos', licence: 'OFL-1.1', category: 'serif', styles: ALL, names: /tinos/i,
    metricAliases: /times|liberation ?serif|nimbus ?rom/i },
  { family: 'Cousine', slug: 'cousine', licence: 'OFL-1.1', category: 'mono', styles: ALL, names: /cousine/i,
    metricAliases: /courier|liberation ?mono|nimbus ?mono/i },
  { family: 'Carlito', slug: 'carlito', licence: 'OFL-1.1', category: 'sans', styles: ALL, names: /carlito/i, metricAliases: /calibri/i },
  { family: 'Caladea', slug: 'caladea', licence: 'OFL-1.1', category: 'serif', styles: ALL, names: /caladea/i, metricAliases: /cambria/i },
  { family: 'Noto Sans', slug: 'noto-sans', licence: 'OFL-1.1', category: 'sans', styles: ALL, names: /noto ?sans(?! ?mono)/i, subsets: NOTO_SUBSETS },
  { family: 'Noto Serif', slug: 'noto-serif', licence: 'OFL-1.1', category: 'serif', styles: ALL, names: /noto ?serif/i, subsets: NOTO_SUBSETS },
  { family: 'Roboto', slug: 'roboto', licence: 'OFL-1.1', category: 'sans', styles: ALL, names: /roboto(?! ?(mono|slab|condensed))/i },
  { family: 'Open Sans', slug: 'open-sans', licence: 'OFL-1.1', category: 'sans', styles: ALL, names: /open ?sans/i },
  { family: 'Lato', slug: 'lato', licence: 'OFL-1.1', category: 'sans', styles: ALL, names: /\blato/i },
  { family: 'Inter', slug: 'inter', licence: 'OFL-1.1', category: 'sans', styles: ALL, names: /\binter\b/i },
  { family: 'Montserrat', slug: 'montserrat', licence: 'OFL-1.1', category: 'sans', styles: ALL, names: /montserrat/i },
  { family: 'Source Serif 4', slug: 'source-serif-4', licence: 'OFL-1.1', category: 'serif', styles: ALL, names: /source ?serif/i },
  { family: 'Merriweather', slug: 'merriweather', licence: 'OFL-1.1', category: 'serif', styles: ALL, names: /merriweather/i },
  { family: 'EB Garamond', slug: 'eb-garamond', licence: 'OFL-1.1', category: 'serif', styles: ALL, names: /garamond/i },
  { family: 'PT Serif', slug: 'pt-serif', licence: 'OFL-1.1', category: 'serif', styles: ALL, names: /pt ?serif/i },
  { family: 'Fira Mono', slug: 'fira-mono', licence: 'OFL-1.1', category: 'mono', styles: ['regular', 'bold'], names: /fira ?(mono|code)/i },
  { family: 'JetBrains Mono', slug: 'jetbrains-mono', licence: 'OFL-1.1', category: 'mono', styles: ALL, names: /jetbrains/i },
  { family: 'Caveat', slug: 'caveat', licence: 'OFL-1.1', category: 'handwriting', styles: ['regular', 'bold'], names: /caveat/i },
  { family: 'Noto Sans Tamil', slug: 'noto-sans-tamil', licence: 'OFL-1.1', category: 'sans', styles: ['regular', 'bold'],
    names: /noto ?sans ?tamil/i, subsets: ['tamil', 'latin', 'latin-ext'], script: /[\u0B80-\u0BFF]/ },
];

const STYLE_FILE: Record<FontStyleKey, string> = { regular: '400-normal', bold: '700-normal', italic: '400-italic' };

/** File names (in /vendor/fonts/ and in the package's files/ dir) for one style: Latin first, then Latin Extended. */
export const fontFileNames = (font: OpenFont, style: FontStyleKey): string[] =>
  (font.subsets ?? ['latin', 'latin-ext']).map((subset) => `${font.slug}-${subset}-${STYLE_FILE[style]}.woff2`);

/** The closest style the family actually ships. */
export const bestStyle = (font: OpenFont, bold: boolean, italic: boolean): FontStyleKey =>
  italic && font.styles.includes('italic') ? 'italic' : bold && font.styles.includes('bold') ? 'bold' : 'regular';

export const fontUrl = (file: string) => `/vendor/fonts/${file}`;

/** The open font that is metric-compatible with a PDF font name (Arial → Arimo, Calibri → Carlito …). */
export const metricCompatible = (pdfFontName: string): OpenFont | undefined =>
  OPEN_FONTS.find((f) => f.metricAliases?.test(pdfFontName.replace(/^[A-Z]{6}\+/, '')));

/** The open font that is the very family a PDF font name refers to, if we ship it. */
export const sameFamily = (pdfFontName: string): OpenFont | undefined =>
  OPEN_FONTS.find((f) => f.names.test(pdfFontName.replace(/^[A-Z]{6}\+/, '').replace(/[-_,]/g, ' ')));
