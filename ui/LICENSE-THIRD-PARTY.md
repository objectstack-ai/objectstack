# Third-Party Notices

ObjectUI redistributes a small amount of code from other open-source
projects. The following list tracks those components, their upstream
sources, and the licenses they ship under. All of them may be
redistributed in an Apache-2.0 work; each keeps its own licence and notice.

---

## Vercel AI Elements

- **Upstream:** <https://elements.ai-sdk.dev/> · <https://registry.ai-sdk.dev>
- **License:** Apache-2.0. Copyright 2023 Vercel, Inc. The text is the one in
  [LICENSE](./LICENSE). Earlier versions of this file said MIT; upstream has
  carried an Apache-2.0 `LICENSE` since 2025-08-20, before these files were
  copied.
- **Vendored into:** `packages/plugin-chatbot/src/elements/*.tsx`
- **Components:** `conversation`, `message`, `prompt-input`, `reasoning`,
  `tool`, `sources`, `suggestion`, `code-block`, `loader`, `shimmer`.
- **Local modifications:**
  - Import paths rewritten from `@/components/ui/*` / `@/lib/utils` /
    `@/registry/new-york-v4/ui/*` → `@object-ui/components`.
  - `Slot.Root` (Radix v2 umbrella) normalised to the v1 `Slot` import.
  - `Array.prototype.at(-1)` replaced with index access for ES2020 lib
    compatibility.
  - Size variant `icon-sm` swapped for `icon` on plain `Button` consumers.
- **Re-sync command:** fetch from `https://registry.ai-sdk.dev/<name>.json`,
  copy the `files[].content` payloads, re-apply the import rewrites above.

## shadcn/ui

- **Upstream:** <https://ui.shadcn.com> · <https://github.com/shadcn-ui/ui>
- **License:** MIT © shadcn.
- **Notice:** Copyright (c) 2023 shadcn. The permission notice is the one in
  [LICENSE-MIT](./LICENSE-MIT).
- **Also the origin of** the primitives in `packages/components/src/ui/`, kept in
  step by `scripts/shadcn-sync.js`.
- **Vendored into:** `packages/plugin-chatbot/src/elements/ui/`
  - `button-group.tsx`
  - `input-group.tsx`
- **Rationale:** these two primitives are not yet shipped under
  `packages/components/src/ui/` but are required by the AI Elements layer.
- **Local modifications:** import path rewrites only (see above).

## react-runner

- **Upstream:** <https://github.com/nihgwu/react-runner>
- **License:** MIT, Copyright (c) 2019 Neo. The permission notice is the one in
  [LICENSE-MIT](./LICENSE-MIT).
- **Vendored into:** `packages/react-runtime/src/index.tsx`
- **Local modifications:** inlined and reduced to the transpile-and-evaluate
  core, with an injected scope.

## github-slugger

- **Upstream:** <https://github.com/Flet/github-slugger>
- **License:** ISC (c) Dan Flettre.
- **Vendored into:** `scripts/github-slug.mjs`
- **What:** the generated character table `slug()` strips, plus the `slug()` and
  duplicate-suffix (`-1`/`-2`) logic built on it.
- **Rationale:** `scripts/check-doc-links.mjs` resolves heading anchors, so it
  needs the exact rule both renderers use — and it is one of the gates a
  workflow runs BEFORE `pnpm install`, so it may not import a package. The
  table is copied rather than re-derived because a Unicode property escape is
  not equivalent to it; the vendored file's header has the measurement.
- **Local modifications:** ESM export shape only — the class is a named export
  and drops the unused `maintainCase` / `reset()` surface. The character table
  is byte-for-byte upstream.
- **Re-sync command:** copy the `regex` export out of the installed
  `github-slugger/regex.js` (already a dependency of `@object-ui/plugin-markdown`
  and of `fumadocs-core`), then run
  `pnpm exec vitest run scripts/__tests__/check-doc-links.test.ts` — it pins this
  copy against the real package over every code point.

---

If you add another upstream-sourced file under `packages/`, append it to this
list with the same shape: upstream link, license, files affected, and any
local edits. The same applies to repo tooling under `scripts/`.
