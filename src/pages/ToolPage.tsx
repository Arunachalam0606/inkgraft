import { ChevronLeft } from 'lucide-react';
import { Suspense } from 'react';
import { CATEGORIES, type Tool } from '../lib/registry';
import { FAMILY_TINT } from '../lib/families';
import { navigate } from '../lib/router';
import { DropProvider } from '../components/ui';
import { TOOL_UI } from '../tools';

/**
 * Tool page: a compact header (icon, title, one line), then the workspace across the full content width.
 * The workspace is a flex column so an empty tool's Dropzone fills the rest of the screen.
 * DropProvider makes the whole window a drop target for the tool's first Dropzone.
 */
export default function ToolPage({ tool }: { tool: Tool }) {
  const UI = TOOL_UI[tool.id];
  const Icon = tool.icon;
  const cat = CATEGORIES.find((c) => c.id === tool.category)?.name;
  return (
    <DropProvider name={tool.name}>
      {/* a tool that marks its workspace data-phone-editor fills the phone screen under the top bar (no title, no padding, no page scroll) */}
      <section className="ig-enter group/page mx-auto flex min-h-[calc(100dvh-var(--chrome,0px))] w-full max-w-[1480px] flex-col px-4 pt-4 pb-8 sm:px-6 md:px-8 md:pt-6 lg:px-10 max-md:has-[[data-phone-editor]]:h-[calc(100dvh-52px-var(--safe-b))] max-md:has-[[data-phone-editor]]:min-h-0 max-md:has-[[data-phone-editor]]:p-0">
        <nav aria-label="Breadcrumb" className="mb-4 hidden items-center gap-1 text-[13px] text-muted md:flex">
          <button onClick={() => navigate('/')} className="group -ml-1 flex items-center gap-0.5 rounded-full py-1 pr-2 pl-1 transition-colors hover:text-fg">
            <ChevronLeft className="size-4 transition-transform group-hover:-translate-x-0.5" />All tools
          </button>
          <span className="text-faint">/</span><span className="px-2">{cat}</span>
        </nav>
        <header className="mb-5 flex max-md:group-has-[[data-phone-editor]]/page:hidden items-center gap-4 md:mb-6">
          <span className="grid size-12 shrink-0 place-items-center rounded-[14px] text-fg shadow-[inset_0_0_0_1px_var(--line)]" style={{ background: FAMILY_TINT[tool.category] }}>
            <Icon className="size-[22px]" strokeWidth={1.6} />
          </span>
          <div className="min-w-0 flex-1">
            <h1 data-large-title className="text-[clamp(26px,3vw,34px)] leading-[1.05] font-medium tracking-[-0.035em]">{tool.name}</h1>
            <p className="mt-1 line-clamp-2 text-[15px] text-muted md:line-clamp-1">{tool.desc}</p>
          </div>
          <span className="hidden shrink-0 items-center gap-2 font-mono text-[12px] text-muted lg:flex"><i className="size-[7px] rounded-full bg-accent" />0 bytes uploaded</span>
        </header>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Suspense fallback={<div className="min-h-[50dvh] flex-1 animate-pulse rounded-[20px] bg-surface" />}>
            {UI ? <UI /> : <p className="text-muted">This tool is on its way.</p>}
          </Suspense>
        </div>
      </section>
    </DropProvider>
  );
}
