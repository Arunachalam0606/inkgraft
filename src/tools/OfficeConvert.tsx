import { useEffect, useRef, useState } from 'react';

import { Check, Copy } from 'lucide-react';

import { PreviewPane, friendly, usePreview, useSinglePdf } from '../components/pages';
import {
  Button,
  Done,
  Dropzone,
  ErrorNote,
  FileChip,
  Group,
  Segmented,
} from '../components/ui';

import { baseName, download, formatBytes, openPdf, readBytes, renderPage } from '../lib/pdf';
import { excelToPdf, pptxToPdf, wordToPdf } from '../lib/officeToPdf';
import { pdfToExcel, pdfToMarkdown, pdfToPptx, pdfToWord } from '../lib/pdfToOffice';
import { convertToPdfA, type PdfAPart } from '../lib/pdfa';
import type { PageArt } from '../lib/pdfToWordLayout';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface OptionChoice {
  value: string;
  label: string;
}

interface PdfExportToolProps {
  action: string;
  dropHint: string;
  optionLabel: string;
  optionId: string;
  options: OptionChoice[];
  defaultOption: string;
  note: string;
  extension: string;
  mimeType: string;
  convert: (bytes: Uint8Array, option: string) => Promise<Uint8Array>;
}

function PdfExportTool(props: PdfExportToolProps) {
  const {
    action,
    dropHint,
    optionLabel,
    optionId,
    options,
    defaultOption,
    note,
    extension,
    mimeType,
    convert,
  } = props;

  const { pdf, error, open, reset, setError } = useSinglePdf();

  const [selectedOption, setSelectedOption] = useState(defaultOption);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();

  const handleRun = async () => {
    if (!pdf) return;
    setBusy(true);
    setError(undefined);

    try {
      const out = await convert(pdf.bytes, selectedOption);
      const outName = `${baseName(pdf.file.name)}.${extension}`;
      download(out, outName, mimeType);
      setDone(`${pdf.count} page${pdf.count === 1 ? '' : 's'} · ${formatBytes(out.length)} · ${outName}`);
    } catch (err) {
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    reset();
    setDone(undefined);
  };

  if (!pdf) {
    return (
      <section>
        <Dropzone onFiles={([file]) => void open(file)} hint={dropHint} />

        <ErrorNote error={error} />
      </section>
    );
  }

  return (
    <section>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={handleReset} />

      <div className="mt-6 max-w-[640px] space-y-5 rounded-2xl border border-line bg-surface p-5">
        <Group label={optionLabel}>
          <Segmented
            id={optionId}
            value={selectedOption}
            onChange={(value) => {
              setSelectedOption(value);
              setDone(undefined);
            }}
            options={options}
          />
        </Group>

        <p className="text-[13px] text-muted">{note}</p>

        <Button busy={busy} onClick={() => void handleRun()} className="w-full">
          {action}
        </Button>

        <ErrorNote error={error} />
      </div>

      <Done show={!!done} title="Converted — downloading" detail={done} onAgain={handleReset} />
    </section>
  );
}

interface OfficeToPdfToolProps {
  accept: string;
  dropLabel: string;
  dropHint: string;
  formatLabel: string;
  optionLabel: string;
  optionId: string;
  options: OptionChoice[];
  defaultOption: string;
  note: string;
  convert: (bytes: Uint8Array, title: string, option: string) => Promise<Uint8Array>;
}

function OfficeToPdfTool(props: OfficeToPdfToolProps) {
  const {
    accept,
    dropLabel,
    dropHint,
    formatLabel,
    optionLabel,
    optionId,
    options,
    defaultOption,
    note,
    convert,
  } = props;

  const cachedPdfRef = useRef<{ key: string; bytes: Uint8Array } | undefined>(undefined);
  const convertRef = useRef(convert);
  convertRef.current = convert;

  const [file, setFile] = useState<File>();
  const [sourceBytes, setSourceBytes] = useState<Uint8Array>();
  const [selectedOption, setSelectedOption] = useState(defaultOption);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [pageCount, setPageCount] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  const handleOpenFile = async (selectedFile: File) => {
    setError(undefined);
    setDone(undefined);
    setPreviewUrl(undefined);
    setPageCount(undefined);
    cachedPdfRef.current = undefined;

    try {
      const bytes = await readBytes(selectedFile);
      setFile(selectedFile);
      setSourceBytes(bytes);
    } catch (err) {
      setError(`Couldn’t read that file: ${(err as Error).message}`);
    }
  };

  const handleReset = () => {
    setFile(undefined);
    setSourceBytes(undefined);
    setPreviewUrl(undefined);
    setPageCount(undefined);
    setError(undefined);
    setDone(undefined);
    cachedPdfRef.current = undefined;
  };

  const handleDownload = async () => {
    if (!file || !sourceBytes) return;
    setBusy(true);
    setError(undefined);

    try {
      const cacheKey = `${file.name}:${sourceBytes.length}:${selectedOption}`;
      const pdfBytes =
        cachedPdfRef.current?.key === cacheKey
          ? cachedPdfRef.current.bytes
          : await convertRef.current(sourceBytes, baseName(file.name), selectedOption);
      cachedPdfRef.current = { key: cacheKey, bytes: pdfBytes };

      const outName = `${baseName(file.name)}.pdf`;
      download(pdfBytes, outName, 'application/pdf');
      const doc = await openPdf(pdfBytes);
      const pages = doc.numPages;
      void doc.loadingTask.destroy();
      setDone(`${pages} page${pages === 1 ? '' : 's'} · ${formatBytes(pdfBytes.length)} · ${outName}`);
    } catch (err) {
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!file || !sourceBytes) return;
    let alive = true;
    const cacheKey = `${file.name}:${sourceBytes.length}:${selectedOption}`;

    const timer = setTimeout(async () => {
      try {
        const pdfBytes = await convertRef.current(sourceBytes, baseName(file.name), selectedOption);
        if (!alive) return;
        cachedPdfRef.current = { key: cacheKey, bytes: pdfBytes };

        const doc = await openPdf(pdfBytes);
        const canvas = await renderPage(doc, 1, { width: 520 });
        const pages = doc.numPages;
        void doc.loadingTask.destroy();

        if (!alive) return;
        setPreviewUrl(canvas.toDataURL('image/jpeg', 0.85));
        setPageCount(pages);
        setError(undefined);
      } catch (err) {
        if (alive) setError(friendly(err));
      }
    }, 150);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [file, sourceBytes, selectedOption]);

  if (!file) {
    return (
      <section>
        <Dropzone
          accept={accept}
          label={dropLabel}
          hint={dropHint}
          onFiles={([selected]) => void handleOpenFile(selected)}
        />

        <ErrorNote error={error} />
      </section>
    );
  }

  const chipExtra = pageCount ? ` · ${formatLabel} · ${pageCount} pages` : ` · ${formatLabel}`;

  return (
    <section>
      <FileChip file={file} extra={chipExtra} onRemove={handleReset} />

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className="space-y-5 rounded-2xl border border-line bg-surface p-5">
          <Group label={optionLabel}>
            <Segmented
              id={optionId}
              value={selectedOption}
              onChange={(value) => {
                setSelectedOption(value);
                setPreviewUrl(undefined);
                setDone(undefined);
              }}
              options={options}
            />
          </Group>

          <p className="text-[13px] text-muted">{note}</p>

          <Button busy={busy} onClick={() => void handleDownload()} className="w-full">
            Create PDF
          </Button>

          <ErrorNote error={error} />
        </div>

        <PreviewPane url={previewUrl} />
      </div>

      <Done show={!!done} title="Created — downloading" detail={done} onAgain={handleReset} />
    </section>
  );
}

/** The text-free copy of each page at 150 dpi, as the smaller of PNG and JPEG; blank pages give nothing. */
async function renderArt(stripped: Uint8Array): Promise<(PageArt | undefined)[]> {
  const doc = await openPdf(stripped);
  try {
    const art: (PageArt | undefined)[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const canvas = await renderPage(doc, n, { scale: 150 / 72 });
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      if (data.some((value) => value < 250)) {
        const encode = (type: string) => new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This page is too large to render.'))), type, 0.85));
        const [png, jpg] = await Promise.all([encode('image/png'), encode('image/jpeg')]);
        const smaller = png.size <= jpg.size ? png : jpg;
        art.push({ type: smaller === png ? 'png' : 'jpg', data: new Uint8Array(await smaller.arrayBuffer()) });
      } else art.push(undefined);
      canvas.width = 0;
    }
    return art;
  } finally {
    await doc.loadingTask.destroy();
  }
}

export function PdfToWord() {
  return (
    <PdfExportTool
      action="Convert to Word (.docx)"
      dropHint="Same page layout, editable text · stays on this device"
      optionLabel="Layout"
      optionId="pdf-to-word-layout"
      defaultOption="layout"
      options={[
        { value: 'layout', label: 'Same layout' },
        { value: 'breaks', label: 'Text pages' },
        { value: 'flow', label: 'Text flow' },
      ]}
      note="Same layout puts each line in a text box where it was, over a picture of rules, fills and photos. Scans, rotated and right-to-left lines stay in the picture; run Clean Up Scan first on scans. For Google Docs or Word to PDF, use a text option."
      extension="docx"
      mimeType={DOCX_MIME}
      convert={(bytes, option) => option === 'layout'
        ? pdfToWord(bytes, { renderArt })
        : pdfToWord(bytes, { layout: 'flow', pageBreaks: option === 'breaks' })}
    />
  );
}

export function PdfToPptx() {
  return (
    <PdfExportTool
      action="Convert to PowerPoint (.pptx)"
      dropHint="Each PDF page becomes an editable slide · stays on this device"
      optionLabel="Slide aspect ratio"
      optionId="pdf-to-pptx-ratio"
      defaultOption="16x9"
      options={[
        { value: '16x9', label: '16:9 Widescreen' },
        { value: '4x3', label: '4:3 Standard' },
      ]}
      note="Extracts titles and text blocks from each PDF page into editable PowerPoint slides."
      extension="pptx"
      mimeType={PPTX_MIME}
      convert={(bytes, option) =>
        pdfToPptx(bytes, { layout: option === '4x3' ? '4x3' : '16x9' })
      }
    />
  );
}

export function PdfToExcel() {
  return (
    <PdfExportTool
      action="Convert to Excel (.xlsx)"
      dropHint="Tables & structured PDFs · rows and columns clustered by X/Y position"
      optionLabel="Sheets"
      optionId="pdf-to-excel-sheets"
      defaultOption="per-page"
      options={[
        { value: 'per-page', label: 'One sheet per page' },
        { value: 'single', label: 'Combine into one sheet' },
      ]}
      note="Clusters positioned text items by vertical rows and horizontal columns into an Excel workbook."
      extension="xlsx"
      mimeType={XLSX_MIME}
      convert={(bytes, option) => pdfToExcel(bytes, { singleSheet: option === 'single' })}
    />
  );
}

export function WordToPdf() {
  return (
    <OfficeToPdfTool
      accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      dropLabel="Drop a Word (.docx) file here or click to choose"
      dropHint="DOCX files · converted locally on this device"
      formatLabel="DOCX"
      optionLabel="Orientation"
      optionId="word-to-pdf-orient"
      defaultOption="portrait"
      options={[
        { value: 'portrait', label: 'Portrait' },
        { value: 'landscape', label: 'Landscape' },
      ]}
      note="Parses headings, lists, tables, and inline emphasis into a clean selectable PDF."
      convert={(bytes, title, option) =>
        wordToPdf(bytes, { title, landscape: option === 'landscape' })
      }
    />
  );
}

export function PptxToPdf() {
  return (
    <OfficeToPdfTool
      accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
      dropLabel="Drop a PowerPoint (.pptx) file here or click to choose"
      dropHint="PPTX files · converted locally on this device"
      formatLabel="PPTX"
      optionLabel="Slide footer"
      optionId="pptx-to-pdf-nums"
      defaultOption="numbers"
      options={[
        { value: 'numbers', label: 'Show slide numbers' },
        { value: 'clean', label: 'Hide numbers' },
      ]}
      note="Renders slide titles, bullet lists, and tables into crisp landscape PDF pages."
      convert={(bytes, title, option) =>
        pptxToPdf(bytes, { title, showSlideNumbers: option === 'numbers' })
      }
    />
  );
}

export function ExcelToPdf() {
  return (
    <OfficeToPdfTool
      accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
      dropLabel="Drop an Excel (.xlsx / .xls) file here or click to choose"
      dropHint="XLSX or XLS spreadsheets · converted locally on this device"
      formatLabel="Spreadsheet"
      optionLabel="Orientation"
      optionId="excel-to-pdf-orient"
      defaultOption="auto"
      options={[
        { value: 'auto', label: 'Auto' },
        { value: 'portrait', label: 'Portrait' },
        { value: 'landscape', label: 'Landscape' },
      ]}
      note="Formats every worksheet as a paginated table with repeating headers and gridlines."
      convert={(bytes, title, option) =>
        excelToPdf(bytes, {
          title,
          orientation: option as 'auto' | 'portrait' | 'landscape',
        })
      }
    />
  );
}

export function PdfToMarkdown() {
  const { pdf, error, open, reset, setError } = useSinglePdf();

  const [markdown, setMarkdown] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState<string>();

  const handleDownload = () => {
    if (!pdf || markdown === undefined) return;
    const outName = `${baseName(pdf.file.name)}.md`;
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    download(blob, outName, 'text/markdown;charset=utf-8');
    setDone(`${formatBytes(blob.size)} · ${outName}`);
  };

  const handleCopy = async () => {
    if (!markdown) return;
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleReset = () => {
    reset();
    setMarkdown(undefined);
    setDone(undefined);
    setCopied(false);
  };

  useEffect(() => {
    setMarkdown(undefined);
    if (!pdf) return;

    let alive = true;
    void (async () => {
      try {
        const md = await pdfToMarkdown(pdf.bytes);
        if (alive) setMarkdown(md);
      } catch (err) {
        if (alive) setError(friendly(err));
      }
    })();

    return () => {
      alive = false;
    };
  }, [pdf, setError]);

  if (!pdf) {
    return (
      <section>
        <Dropzone
          onFiles={([file]) => void open(file)}
          hint="Reconstructs headings, paragraphs & lists · stays on this device"
        />

        <ErrorNote error={error} />
      </section>
    );
  }

  const isEmpty = markdown !== undefined && !markdown.trim();
  const wordCount = markdown ? markdown.split(/\s+/).filter(Boolean).length : 0;

  return (
    <section>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={handleReset} />

      <ErrorNote error={error} />

      {isEmpty && (
        <p className="mt-4 text-[14px] text-warning">
          No selectable text — this looks like a scan. Run{' '}
          <a className="underline" href="/tools/ocr">
            Searchable PDF (OCR)
          </a>{' '}
          first.
        </p>
      )}

      {markdown !== undefined && !isEmpty && (
        <div className="mt-6">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={handleDownload}>Download .md</Button>

            <Button variant="secondary" onClick={() => void handleCopy()}>
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              <span>{copied ? 'Copied' : 'Copy Markdown'}</span>
            </Button>

            <span className="ml-auto text-[13px] text-faint">
              {wordCount.toLocaleString()} words
            </span>
          </div>

          <pre className="mt-4 max-h-[60vh] overflow-auto rounded-2xl border border-line bg-bg p-5 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap text-muted">
            {markdown}
          </pre>
        </div>
      )}

      <Done show={!!done} title="Downloaded" detail={done} onAgain={handleReset} />
    </section>
  );
}

export function PdfToPdfA() {
  const { pdf, error, open, reset, setError } = useSinglePdf();

  const defaultPart: PdfAPart = '2B';
  const [part, setPart] = useState<PdfAPart>(defaultPart);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();

  const live = usePreview(pdf, (bytes) => convertToPdfA(bytes, part), part);

  const handleRun = async () => {
    if (!pdf) return;
    setBusy(true);
    setError(undefined);

    try {
      const out = await convertToPdfA(pdf.bytes, part);
      const outName = `${baseName(pdf.file.name)}-pdfa-${part.toLowerCase()}.pdf`;
      download(out, outName, 'application/pdf');
      setDone(`PDF/A-${part.toLowerCase()} · ${formatBytes(out.length)} · ${outName}`);
    } catch (err) {
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    reset();
    setDone(undefined);
  };

  if (!pdf) {
    return (
      <section>
        <Dropzone
          onFiles={([file]) => void open(file)}
          hint="Archival PDF/A-1b or PDF/A-2b · stays on this device"
        />

        <ErrorNote error={error} />
      </section>
    );
  }

  return (
    <section>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={handleReset} />

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className="space-y-5 rounded-2xl border border-line bg-surface p-5">
          <Group label="Archival standard">
            <Segmented
              id="pdfa-part"
              value={part}
              onChange={(value) => {
                setPart(value);
                setDone(undefined);
              }}
              options={[
                { value: '2B', label: 'PDF/A-2b' },
                { value: '1B', label: 'PDF/A-1b' },
              ]}
            />
          </Group>

          <p className="text-[13px] text-muted">
            Normalizes the PDF structure, strips JavaScript, encryption, and external links, embeds
            an sRGB OutputIntent profile, and writes PDF/A-{part.toLowerCase()} XMP metadata.
          </p>

          <Button busy={busy} onClick={() => void handleRun()} className="w-full">
            Convert to PDF/A-{part.toLowerCase()}
          </Button>

          <ErrorNote error={live.err || error} />
        </div>

        <PreviewPane url={live.url} />
      </div>

      <Done show={!!done} title="Converted — downloading" detail={done} onAgain={handleReset} />
    </section>
  );
}
