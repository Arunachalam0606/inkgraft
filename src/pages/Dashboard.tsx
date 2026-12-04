import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CATEGORIES, TOOLS, toolById, type CategoryId, type Tool } from '../lib/registry';
import { FAMILY_TINT } from '../lib/families';
import { openTool } from '../components/CommandPalette';
import { FileIcon, type FileKind } from '../components/ui';
import { ToolRow } from '../components/ToolRow';
import GraftFigure from '../figure/GraftFigure';

interface TileSpec { title: string; desc: string; ids: string[]; cat?: CategoryId; tone?: 'pine' | 'mint'; wide?: boolean; flow?: [FileKind[], FileKind[]] }

const TILES: TileSpec[] = [
  { title: 'Convert from PDF', desc: 'Editable Word, Excel and PowerPoint files, rebuilt from the page.', cat: 'from-pdf', wide: true, flow: [['PDF'], ['DOC', 'XLS', 'PPT', 'MD']],
    ids: ['pdf-to-word', 'pdf-to-excel', 'pdf-to-pptx', 'pdf-to-markdown', 'pdf-to-pdfa', 'pdf-to-epub'] },
  { title: 'Edit in place', desc: 'Real text in its own font, with a sidebar to match.', tone: 'pine', ids: ['edit-pdf', 'sign', 'redact', 'fill-form'] },
  { title: 'Make it look scanned', desc: 'Office, photocopier or phone looks, with filters.', cat: 'scan', ids: ['scan-copy', 'pdf-filters', 'scan-document'] },
  { title: 'Pages', desc: 'Merge, split by text, bookmarks or size.', cat: 'pages', ids: ['merge', 'split', 'organize', 'compress'] },
  { title: 'Ask your PDF', desc: 'Summaries and answers from a model that runs on your device.', tone: 'mint', ids: ['ai-chat', 'ai-summarize', 'audio-to-pdf'] },
  { title: 'Convert to PDF', desc: 'Office files, images, eBooks and audio in, a clean PDF out.', cat: 'to-pdf', wide: true, flow: [['DOC', 'XLS', 'PPT', 'IMG', 'EPUB', 'AUDIO'], ['PDF']],
    ids: ['word-to-pdf', 'excel-to-pdf', 'pptx-to-pdf', 'images-to-pdf', 'ebook-to-pdf', 'audio-to-pdf'] },
  { title: 'Security', desc: 'Protect, unlock, auto-redact and check redactions.', cat: 'security', ids: ['encrypt', 'unlock', 'auto-redact', 'fingerprint'] },
];

// the things other PDF sites don't do on your own device
const FEATURES = [
  { id: 'edit-pdf', title: 'Edit the real text', body: 'Click a line and type, in the document’s own font.' },
  { id: 'scan-editor', title: 'Edit a scanned page', body: 'New letters are cut from the scan itself.' },
  { id: 'scan-copy', title: 'Make a scanned copy', body: 'Office, photocopier or phone looks, with tilt and grain.' },
  { id: 'ai-chat', title: 'Ask your PDF', body: 'Answers, summaries and translation from an on-device model.' },
];

function Hero() {
  const ready = TOOLS.filter((t) => t.ready).length;
  return (
    <section className="rounded-b-[28px] bg-pine px-6 pt-10 pb-10 text-on-pine sm:px-10 lg:pt-16">
      <div className="mx-auto max-w-[1200px]">
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-8 lg:grid-cols-2 lg:gap-12">
          <div>
            <h1 data-large-title className="text-[clamp(2.3rem,4.6vw,4rem)] leading-[1.03] font-medium tracking-[-0.045em]">Edit PDFs and scans. Nothing is uploaded.</h1>
            <p className="mt-5 max-w-[46ch] text-[17px] leading-relaxed text-on-pine-muted">
              Change real text, fix a scanned page in its own typeface, and ask a model on your device. Plus convert, sign and redact.
            </p>
            <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 font-mono text-[12.5px] text-on-pine-muted">
              {['0 bytes uploaded', `${ready} tools`, 'Works offline'].map((f) => (
                <li key={f} className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-mint" />{f}</li>
              ))}
            </ul>
            <a href="#tools" className="mt-7 inline-flex h-11 items-center rounded-full px-5 text-[15px] font-medium shadow-[inset_0_0_0_1px_#ffffff33] transition-colors hover:bg-white/10 active:scale-[0.97] active:bg-white/10">See all tools</a>
          </div>
          <GraftFigure />
        </div>
        <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {FEATURES.map((f) => {
            const tool = toolById(f.id);
            return tool && (
              <button key={f.id} onClick={() => openTool(tool)} className="flex items-start justify-between gap-3 rounded-[20px] bg-white/[0.07] p-5 text-left transition-[background-color,transform] duration-150 hover:bg-white/[0.12] active:scale-[0.98]">
                <span>
                  <span className="block text-[19px] font-medium tracking-[-0.02em]">{f.title}</span>
                  <span className="mt-1 block text-[14px] leading-snug text-on-pine-muted">{f.body}</span>
                </span>
                <ArrowUpRight className="mt-1 size-4 shrink-0 text-mint" />
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function Tile({ spec }: { spec: TileSpec }) {
  const tools = spec.ids.map(toolById).filter((t): t is Tool => !!t?.ready);
  const tone = spec.tone === 'pine' ? 'bg-pine text-on-pine' : spec.tone === 'mint' ? 'bg-mint text-mint-ink' : 'text-fg';
  const soft = spec.tone === 'pine' ? 'text-on-pine-muted' : spec.tone === 'mint' ? 'text-mint-ink/70' : 'text-muted';
  const pill = spec.tone === 'pine' ? 'bg-white/10 text-on-pine hover:bg-white/20' : spec.tone === 'mint' ? 'bg-white/55 text-mint-ink hover:bg-white/80' : 'bg-raised/75 text-fg hover:bg-raised [[data-theme=dark]_&]:bg-white/10 [[data-theme=dark]_&]:hover:bg-white/20';
  return (
    <div style={spec.cat ? { background: FAMILY_TINT[spec.cat] } : undefined}
      className={`col-span-12 grid content-start gap-3.5 rounded-[20px] p-6 ${spec.wide ? 'lg:col-span-8' : 'md:col-span-6 lg:col-span-4'} ${tone}`}>
      <h3 className="text-[22px] leading-tight font-medium tracking-[-0.025em]">{spec.title}</h3>
      <p className={`text-[14.5px] leading-snug ${soft}`}>{spec.desc}</p>
      {spec.flow && (
        <div className="flex flex-wrap items-center gap-2.5" aria-hidden>
          <span className="flex gap-2.5">{spec.flow[0].map((k) => <FileIcon key={k} kind={k} />)}</span>
          <ArrowRight className={`size-5 ${soft}`} />
          <span className="flex gap-2.5">{spec.flow[1].map((k) => <FileIcon key={k} kind={k} />)}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {tools.map((t) => (
          <button key={t.id} onClick={() => openTool(t)} className={`rounded-full px-[11px] py-[5px] text-[13px] transition-[background-color,transform] duration-150 active:scale-[0.97] pointer-coarse:py-2 ${pill}`}>{t.name}</button>
        ))}
      </div>
    </div>
  );
}

function AllTools() {
  const [cat, setCat] = useState<CategoryId | 'all'>('all');
  const groups = useMemo(() => CATEGORIES.filter((c) => cat === 'all' || c.id === cat).map((c) => ({ ...c, tools: TOOLS.filter((t) => t.category === c.id) })), [cat]);
  return (
    <section className="mx-auto max-w-[1200px] px-6 pt-16 pb-20 sm:px-10" id="tools">
      <h2 className="text-[clamp(1.8rem,3vw,2.4rem)] font-medium tracking-[-0.04em]">All tools</h2>
      <p className="mt-2 text-muted">{TOOLS.length} tools, all running on your device. No limits, no watermark, no account.</p>

      <div className="sticky top-[calc(52px+var(--safe-t))] z-20 -mx-6 mt-6 flex gap-2 overflow-x-auto bg-bg px-6 py-3 no-scrollbar sm:-mx-10 sm:px-10 lg:top-0" role="tablist" aria-label="Tool categories">
        {[{ id: 'all' as const, name: 'All' }, ...CATEGORIES].map((c) => (
          <button key={c.id} role="tab" aria-selected={cat === c.id} onClick={() => setCat(c.id)}
            className={`shrink-0 rounded-full px-4 py-2 text-[14px] transition-colors active:scale-[0.97] pointer-coarse:min-h-11 ${cat === c.id ? 'bg-fg text-bg' : 'text-muted shadow-[inset_0_0_0_1px_var(--line)] hover:text-fg hover:shadow-[inset_0_0_0_1px_var(--line-strong)]'}`}>
            {c.name}
          </button>
        ))}
      </div>

      {groups.map((g) => (
        <div key={g.id} className="mt-8">
          <h3 className="border-b border-line pb-3 font-mono text-[12px] tracking-wide text-faint uppercase">{g.name}</h3>
          <div className="mt-3 grid gap-1 md:grid-cols-2 xl:grid-cols-3">
            {g.tools.map((tool) => <ToolRow key={tool.id} tool={tool} />)}
          </div>
        </div>
      ))}
    </section>
  );
}

export default function Dashboard() {
  return (
    <>
      <Hero />
      <section className="mx-auto grid max-w-[1200px] grid-cols-12 gap-3.5 px-6 pt-10 sm:px-10" aria-label="Tools by kind of work">
        {TILES.map((t) => <Tile key={t.title} spec={t} />)}
      </section>
      <AllTools />
    </>
  );
}
