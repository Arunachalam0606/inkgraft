# Contributing to inkgraft

Thanks for helping. inkgraft is a set of PDF tools that run entirely in the
browser, so every change has to keep two promises: **files never leave the
device**, and **no third-party scripts or servers**.

## Workflow

1. Fork the repository, or create a branch if you have write access. Name it
   `feat/<short-name>`, `fix/<short-name>` or `docs/<short-name>`.
2. Make small, focused commits using
   [Conventional Commits](https://www.conventionalcommits.org/):
   `feat(scope): …`, `fix(scope): …`, `refactor`, `test`, `docs`, `chore`.
   Explain *why* in the commit body.
3. Open a pull request against `main`. Direct pushes to `main` are blocked;
   every pull request needs an approving review from a code owner.

## Before you open a pull request

```sh
npm ci
npm test          # node:test suites in tests/ and test.cjs
npm run build     # typecheck + production build
```

- Pure logic goes in `src/lib/` with a node:test test in `tests/`.
- Every new tool is registered in `src/lib/registry.ts` and lazy-loaded in
  `src/tools/index.ts`.
- New runtime assets (workers, WASM, fonts) are self-hosted through
  `scripts/vendor.mjs`. Do not load anything from a CDN at runtime.
- Do not hard-code personal details, hosting accounts or server URLs.
  Build-time settings go in `.env.local` (see `.env.example`).
- New dependencies or fonts must have a licence compatible with MIT, and
  must be added to `THIRD_PARTY_NOTICES.md` in the same pull request.

## Reporting security issues

Please don't open a public issue. Use GitHub's private vulnerability
reporting on this repository (Security → Report a vulnerability).
