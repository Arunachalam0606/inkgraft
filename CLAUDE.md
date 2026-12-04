# CLAUDE.md — inkgraft

Client-side, privacy-first PDF toolkit (React 19, Vite 8, TypeScript, Tailwind v4). Read `AGENTS.md` for the code layout and `README.md` for the product.

## Stack and commands

- **npm, not bun:** `npm install`, `npm run dev`, `npm test`, `npm run build`.
- Run `npm test && npm run build` before every commit.
- The tool list lives in `src/lib/registry.ts`. Never write a tool count by hand into docs without checking it there.

## Git workflow

- **One worktree per branch** (`git worktree add ../edit-pdf-<name> -b <type>/<name>`). Work only in your own worktree.
- **Never commit to `main`.** Never merge into it. The maintainer merges through a pull request.
- **Small conventional commits** (`feat(scope):`, `fix(scope):`, `docs:`, `chore:`, `refactor:`, `test:`) with a detailed body that explains why. Never rewrite existing commits.
- **No AI or Claude attribution** and no `Co-Authored-By` trailer in commits or pull requests.
- **Push the feature branch after each commit.**
- Keep `HANDOFF.md` and `UPNEXT.md` current when a task completes and before a usage limit runs out.

## Skills to use

- `graphify` for any question about the codebase (see below), `graphify:caveman` for terse output when tokens matter, `ponytail` for the smallest change that works.
- UI work: `ui-taste`, `high-end-visual-design`, `emil-design-eng`, `animate`, `taste-skill:design-taste-frontend`, `tailwind-design-system`, and `anatomy` for explanatory figures.
- Cleanup: `ai-slop-cleaner` (delete only what is proven unused).
- Review: `security-audit` on every merge.
- Discovering more: `find-skills`.

## Security rules

- **The CSP stays strict:** `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, no inline scripts, no `eval`. Today `connect-src` adds only `https://huggingface.co` and `https://us.aws.cdn.hf.co`, for model files.
- **Any new host must be justified in the commit** and listed in `README.md` and `vercel.json`. Prefer none.
- **Self-host wasm, workers, fonts and language data** through `scripts/vendor.mjs`. No CDN at runtime.
- `@huggingface/transformers` is imported only inside `src/lib/localAi.worker.ts`, which keeps the main bundle small.
- **Run a focused security review on every merge** (`security-audit`, guidance mode) and fix findings on a `fix/` branch.
- No personal names, emails, accounts or server details in code. The repository URL comes only from `VITE_REPO_URL` (`src/lib/site.ts`).

## Dependencies and licences

- The app is MIT. Use permissive licences only; do not add non-commercial or restricted-use models (NLLB, Llama, Gemma were rejected).
- Every new dependency, model or font goes into `THIRD_PARTY_NOTICES.md` in the same commit. Fonts also get their OFL text in `licenses/fonts/`.

## Design rules (summary)

- **Colour tokens** (`src/index.css`): pine `#0c3b2b` field, mint `#a1ffcb` is the only accent and means "live" (actions in dark, selection, running scans, switches on). Ink, paper white and green-tinted greys. Dark ground `#08110d`. No purple, indigo or periwinkle. Use `danger`, `success`, `warning` tokens, not raw Tailwind palette colours.
- **Type:** Host Grotesk (weight 500, tight tracking, sentence case) and JetBrains Mono for numbers and status lines. The serif face is for signatures only.
- **Shape lock:** actions are pills, cards radius 20, fields radius 10.
- **Primitives first:** use `src/components/ui.tsx` (`Button`, `Segmented`, `Select`, `Slider`, `Checkbox`, `Switch`, …), `Workspace` for tools with options and `Sheet` on phones. No bare `<select>` or range inputs.
- **Progress** uses the scan lamp (`ScanLamp`), never a spinner, with real counts in the status.
- **Motion:** transform and opacity only, ease-out for enter and exit, UI at most 300 ms (sheets and modals at most 500 ms), springs only for finger-driven motion. Never animate actions people trigger by keyboard many times a day (the command palette is a short fade). Respect `prefers-reduced-motion`.
- **Touch:** 44 px targets on coarse pointers, safe-area insets, `active:` states (hover is already hover-capable only in Tailwind v4).
- **Mixed scripts:** user-text inputs carry `dir="auto"`.
- **Copy:** sentence case, plain, no marketing flourish.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
