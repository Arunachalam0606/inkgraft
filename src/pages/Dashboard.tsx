import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CATEGORIES, TOOLS, toolById, type CategoryId, type Tool } from '../lib/registry';
import { FAMILY_TINT } from '../lib/families';
import { openTool } from '../components/CommandPalette';
import { Button, FileIcon, type FileKind } from '../components/ui';
import { ToolRow } from '../components/ToolRow';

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

function Hero() {
  const ready = TOOLS.filter((t) => t.ready).length;
  const edit = toolById('edit-pdf');
  return (
    <section className="rounded-b-[28px] bg-pine px-6 pt-12 pb-14 text-on-pine sm:px-10 lg:pt-20 lg:pb-20">
      <div className="mx-auto grid max-w-[1200px] gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)] lg:items-end lg:gap-14">
        <h1 data-large-title className="text-[clamp(2.4rem,5.6vw,4.6rem)] leading-[1.02] font-medium tracking-[-0.045em]">PDF tools that never upload your files.</h1>
        <div>
          <p className="max-w-[46ch] text-[17px] leading-relaxed text-on-pine-muted">
            Edit the real text of a PDF in its own font, convert to Word, Excel or PowerPoint, scan, sign and redact. Every tool runs inside your browser.
          </p>
          <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 font-mono text-[12.5px] text-on-pine-muted">
            {['0 bytes uploaded', `${ready} tools`, 'Works offline'].map((f) => (
              <li key={f} className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-mint" />{f}</li>
            ))}
          </ul>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button variant="mint" icon={<ArrowUpRight className="size-3.5" />} onClick={() => edit && openTool(edit)}>Open a PDF</Button>
            <a href="#tools" className="inline-flex h-11 items-center rounded-full px-5 text-[15px] font-medium text-on-pine shadow-[inset_0_0_0_1px_#ffffff33] transition-colors hover:bg-white/10 active:scale-[0.97] active:bg-white/10">See all tools</a>
          </div>
        </div>
      </div>
    </section>
  );
}

function Tile({ spec }: { spec: TileSpec }) {
  const tools = spec.ids.map(toolById).filter((t): t is Tool => !!t?.ready);
  const tone = spec.tone === 'pine' ? 'bg-pine text-on-pine' : spec.tone === 'mint' ? 'bg-mint text-mint-ink' : 'text-fg';
  const soft = spec.tone === 'pine' ? 'text-on-pine-muted' : spec.tone === 'mint' ? 'text-mint-ink/70' : 'text-muted';
  const pill = spec.tone === 'pine' ? 'bg-white/10 text-on-pine hover:bg-white/20' : spec.tone === 'mint' ? 'bg-white/55 text-mint-ink hover:bg-white/80' : 'bg-raised/75 text-fg hover:bg-raised';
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
