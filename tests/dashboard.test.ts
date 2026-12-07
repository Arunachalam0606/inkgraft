import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, TOOLS, toolById } from '../src/lib/registry.ts';
import { TILES } from '../src/lib/dashboardTiles.ts';

test('every tile chip is a real tool', () => {
  for (const t of TILES) for (const id of t.ids) assert.ok(toolById(id), `${t.title}: ${id}`);
});

test('the new scan tools have a chip, and every tool is reachable from the dashboard', () => {
  const chips = new Set(TILES.flatMap((t) => t.ids));
  for (const id of ['scan-clean', 'remove-shadows']) assert.ok(chips.has(id), id);
  // tiles show the headline tools; the All tools list below them shows every category
  const listed = new Set(CATEGORIES.map((c) => c.id));
  for (const t of TOOLS) assert.ok(chips.has(t.id) || listed.has(t.category), t.id);
});
