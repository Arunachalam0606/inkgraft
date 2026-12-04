import type { CategoryId } from './registry';

/** Each tool family wears the colour of the files it works on (dashboard tiles, tool page icon). */
export const FAMILY_TINT: Record<CategoryId, string> = {
  scan: 'var(--t-ppt)',
  pages: 'var(--t-xls)',
  edit: 'var(--surface)',
  'to-pdf': 'var(--t-pdf)',
  'from-pdf': 'var(--t-doc)',
  security: 'var(--surface)',
  ai: 'var(--mint-wash)',
  smart: 'var(--t-doc)',
  business: 'var(--t-xls)',
  collab: 'var(--surface)',
};
