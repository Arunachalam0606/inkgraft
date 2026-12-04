import { toolById, type Tool } from '../lib/registry';
import { ToolRow } from '../components/ToolRow';

export default function ListPage({ title, ids, empty }: { title: string; ids: string[]; empty: string }) {
  const tools = ids.map(toolById).filter(Boolean) as Tool[];
  return (
    <section className="px-6 pt-16 pb-24 sm:px-10">
      <h1 data-large-title className="text-[clamp(1.8rem,3vw,2.4rem)] font-medium tracking-[-0.04em]">{title}</h1>
      {tools.length === 0
        ? <p className="mt-4 max-w-[48ch] text-muted">{empty}</p>
        : <div className="mt-8 grid gap-1 md:grid-cols-2 xl:grid-cols-3">{tools.map((t) => <ToolRow key={t.id} tool={t} />)}</div>}
    </section>
  );
}
