import { Group, Segmented } from './ui';
import { EXPORT_FORMATS, type ExportFormat } from '../lib/exportFormats';

/** Output format choice for a finished PDF. */
export function FormatPicker({ value, onChange }: { value: ExportFormat; onChange: (f: ExportFormat) => void }) {
  return <Group label="Download as"><Segmented id="export-format" size="sm" value={value} onChange={onChange} options={EXPORT_FORMATS.map(({ value: v, label }) => ({ value: v, label }))} /></Group>;
}
