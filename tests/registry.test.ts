import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, TOOLS } from '../src/lib/registry.ts';
import { TOOL_UI } from '../src/tools/index.ts';

test('tool ids are unique and every tool sits in a listed category', () => {
  assert.equal(new Set(TOOLS.map((t) => t.id)).size, TOOLS.length);
  const cats = new Set(CATEGORIES.map((c) => c.id));
  assert.ok(TOOLS.every((t) => cats.has(t.category)));
});

test('every category lists at least one tool, so no menu section is empty', () => {
  for (const c of CATEGORIES) assert.ok(TOOLS.some((t) => t.category === c.id), c.id);
});

test('every ready tool opens something', () => {
  for (const t of TOOLS.filter((x) => x.ready)) assert.ok(t.href || TOOL_UI[t.id], t.id);
});
