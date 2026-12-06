// Rewrites the generated tool list in README.md from src/lib/registry.ts, so the list and its counts cannot drift.
// Run: node scripts/gen-tool-list.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/lib/registry.ts', import.meta.url), 'utf8');
const cats = [...src.matchAll(/\{ id: '([^']+)', name: '([^']+)' \}/g)].map((m) => ({ id: m[1], name: m[2], tools: [] }));
const str = "'((?:[^'\\\\]|\\\\.)*)'";
const toolRe = new RegExp(`^\\s*t\\('([^']+)', ${str}, ${str}, '([^']+)'`, 'gm');
let total = 0;
for (const m of src.matchAll(toolRe)) {
  const cat = cats.find((c) => c.id === m[4]);
  if (!cat) throw new Error(`unknown category ${m[4]} for ${m[1]}`);
  cat.tools.push({ name: m[2], desc: m[3].replace(/\\'/g, "'") });
  total++;
}
const out = [`${total} tools in ${cats.length} categories.`, ''];
for (const c of cats) {
  out.push(`### ${c.name} (${c.tools.length})`, '');
  for (const t of c.tools) out.push(`- **${t.name}**: ${t.desc}`);
  out.push('');
}
const block = out.join('\n').trimEnd();
const file = new URL('../README.md', import.meta.url);
const md = readFileSync(file, 'utf8');
const re = /(<!-- tools:start[^>]*-->\n)[\s\S]*?(\n<!-- tools:end -->)/;
if (!re.test(md)) throw new Error('README.md has no tools:start / tools:end markers');
writeFileSync(file, md.replace(re, (_, a, b) => `${a}\n${block}\n${b}`));
console.log(`README tool list updated: ${total} tools, ${cats.length} categories`);
