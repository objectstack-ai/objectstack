# @objectstack/metadata-fs

## 19.2.0

### Patch Changes

- Updated dependencies [0c0078b]
- Updated dependencies [4955acc]
- Updated dependencies [ff843bd]
- Updated dependencies [5b2dc44]
- Updated dependencies [b81fad2]
- Updated dependencies [69e679e]
- Updated dependencies [fc92fa5]
- Updated dependencies [60458d9]
- Updated dependencies [76050a4]
  - @objectstack/metadata-core@19.2.0

## 19.1.0

### Patch Changes

- Updated dependencies [f21e44d]
- Updated dependencies [31b4f79]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [d1e10d1]
- Updated dependencies [b2ba440]
- Updated dependencies [b3f4664]
- Updated dependencies [0d1ff1d]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [c356c04]
- Updated dependencies [a03b7e8]
- Updated dependencies [0dcfc43]
- Updated dependencies [0d137ee]
- Updated dependencies [bb80438]
- Updated dependencies [395e6f6]
- Updated dependencies [b85dbe4]
- Updated dependencies [5d83780]
- Updated dependencies [73c5566]
- Updated dependencies [7d3594d]
- Updated dependencies [01dca60]
- Updated dependencies [960b871]
- Updated dependencies [3da872c]
- Updated dependencies [e3edde2]
- Updated dependencies [8132f83]
- Updated dependencies [783bb9d]
- Updated dependencies [26b7542]
- Updated dependencies [96bdc0c]
- Updated dependencies [1dfc827]
- Updated dependencies [4836c07]
- Updated dependencies [1a34dfc]
- Updated dependencies [8d9724f]
- Updated dependencies [96a4e1c]
- Updated dependencies [c0a96ed]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [90bbb78]
- Updated dependencies [58cd18d]
- Updated dependencies [27bd956]
- Updated dependencies [0021454]
  - @objectstack/metadata-core@19.1.0

## 19.0.0

### Patch Changes

- 2ef8735: fix(metadata): metadata is served from the compiled artifact and stored metadata, and a metadata file read or written by name stays inside the loader's root
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  **BREAKING** for an app that keeps metadata as loose files in directories named after a metadata type: FROM `MetadataPlugin` reading those files by default TO reading them only with `filesystemLoader: true`.
  
  **What changes for you.** An app's metadata is served from its compiled artifact (`objectstack.json`, built from the app's TypeScript source) and from stored metadata (what Studio and the save doors write). `MetadataPlugin` no longer reads metadata files placed under a directory of your project named after a metadata type (for example `view/my_view.json`) unless you opt in with the new `filesystemLoader: true` option. `os serve`, `os start`, `os dev` and `os verify` do not opt in.
  
  **How to migrate.** If your app kept metadata as loose files in such directories, move each one into your TypeScript source (for example into `defineStack({ views: [...] })` or a `*.view.ts` file) and run `os build`. To keep reading the files for now, construct `MetadataPlugin` with `filesystemLoader: true`.
  
  When files are read, by the opt-in or by a `NodeMetadataManager` you construct yourself, an item is read or written by name only under the directory of its type inside the root:
  
  - A type is one directory name with no glob characters. A name may contain `/` to reach a nested file under its type directory.
  - No part of a type or name may be empty, absolute, contain a backslash or NUL, begin with `.`, consist only of dots and spaces, or be `node_modules`.
  - A file is read only at its real path, and only when that path is inside the root after symbolic links are followed. A file is written only in a directory that is inside the root after symbolic links are followed, and a by-name save writes only a target (and, when asked for, a backup) that does not exist yet or is inside the root after symbolic links are followed; its temporary file never reuses a name a file already holds.
  - A `NodeMetadataManager` that has a type registry reads a directory as metadata only for a type it knows exactly. A manager with no type registry reads every type. Its `filesystemLoader: false` option makes it read and watch no metadata files at all, even with `watch: true`.
  
  A read that breaks these rules is answered as not found, the same as a missing item. A by-name save that breaks them is refused before anything is written. An explicit `path` passed to `FilesystemLoader.save()` is used as given. The file-system metadata repository (`@objectstack/metadata-fs`) follows the same name rules.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/metadata/src/plugin.ts#MetadataPluginOptions) the changed default belongs to a runtime plugin option with no metadata surface, so the ledger has nothing to rewrite; the opt-in and the move into source are stated above -->
- Updated dependencies [61722e9]
- Updated dependencies [2495486]
- Updated dependencies [e114324]
- Updated dependencies [170ca48]
- Updated dependencies [a23164e]
- Updated dependencies [6db1dc2]
- Updated dependencies [eb683b8]
- Updated dependencies [70194ff]
- Updated dependencies [70d07fd]
- Updated dependencies [28588d0]
- Updated dependencies [c45dd80]
- Updated dependencies [021524c]
- Updated dependencies [adb65d1]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [2a6f26a]
- Updated dependencies [d58bf7a]
- Updated dependencies [66452df]
- Updated dependencies [c279520]
- Updated dependencies [520cf3f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [d59478f]
- Updated dependencies [898b056]
- Updated dependencies [61cde6d]
- Updated dependencies [c1fb1fe]
- Updated dependencies [fc7534a]
- Updated dependencies [b706ec6]
- Updated dependencies [724b369]
- Updated dependencies [bb2c500]
- Updated dependencies [2affdcd]
- Updated dependencies [ec852d7]
  - @objectstack/metadata-core@19.0.0

## 19.0.0-next.2

### Patch Changes

- @objectstack/metadata-core@19.0.0-next.2

## 18.6.0

### Patch Changes

- Updated dependencies [d5e6b20]
- Updated dependencies [2487242]
  - @objectstack/metadata-core@18.6.0

## 18.5.0

### Patch Changes

- Updated dependencies [8c88db6]
- Updated dependencies [b462444]
- Updated dependencies [6e28797]
  - @objectstack/metadata-core@18.5.0

## 18.4.0

### Patch Changes

- Updated dependencies [486b0a9]
- Updated dependencies [9ed2ee1]
- Updated dependencies [769adff]
- Updated dependencies [60fe44f]
- Updated dependencies [f108e6d]
- Updated dependencies [8847e09]
- Updated dependencies [3b7219e]
- Updated dependencies [2b3e3eb]
- Updated dependencies [36a8700]
- Updated dependencies [cac0f1a]
- Updated dependencies [8004529]
- Updated dependencies [3299873]
- Updated dependencies [7d13a33]
  - @objectstack/metadata-core@18.4.0

## 18.3.0

### Patch Changes

- Updated dependencies [dbf7e04]
- Updated dependencies [a9f654e]
- Updated dependencies [7dd5a2f]
- Updated dependencies [804a2b0]
- Updated dependencies [5bd3d2f]
- Updated dependencies [c63ce2a]
- Updated dependencies [119931d]
- Updated dependencies [c3842ac]
- Updated dependencies [5b7dbb8]
- Updated dependencies [e62dcc5]
- Updated dependencies [5f7d554]
- Updated dependencies [6a940d1]
- Updated dependencies [9467a1b]
  - @objectstack/metadata-core@18.3.0

## 18.2.0

### Patch Changes

- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- Updated dependencies [7cd2ebf]
- Updated dependencies [be78977]
- Updated dependencies [3446d43]
- Updated dependencies [8061f33]
- Updated dependencies [40f5c6e]
- Updated dependencies [3b480e0]
- Updated dependencies [6e47e16]
  - @objectstack/metadata-core@18.2.0

## 18.1.0

### Patch Changes

- Updated dependencies [b42c621]
- Updated dependencies [386f60f]
- Updated dependencies [dc532e8]
- Updated dependencies [ee63b47]
  - @objectstack/metadata-core@18.1.0

## 18.0.0

### Patch Changes

- a3d47c2: fix(metadata-fs, runtime): metadata writes record the acting user's id or nobody, never the label `'fs'`, and a signed-in save through the runtime dispatcher records the user
  
  Clause-②: no
  
  - **What was wrong (filesystem repository).** `FileSystemRepository` named the label `'fs'` as the writer whenever no user was given. That covered every edit it saw on disk, every file it found that no recorded write produced, and an actor-less `put()`, which read back as `'fs'`. `MetadataPlugin` attaches the repository without naming a user, so this happened on every host that boots it. The contract for these fields (`PutOptions.actor`, `MetadataItem.authoredBy`, `MetadataEvent.actor`) is the acting user's id, or `null` for "nobody".
  - **What it does now.** With no user named, the repository records `null`. A write that names a user records that user, and a write that records `null` reads back as `null`. The `fsActor` option keeps its type. When it is set, it is the user id reported for changes the repository did not write itself, and it no longer replaces a writer that a write recorded. Every event still names its origin on `source: 'fs'`, as before.
  - **What was wrong (runtime dispatcher).** `PUT /api/v1/meta/:type/:name` served by the runtime dispatcher (the `@objectstack/hono` catch-all) saved without the caller's identity, so a signed-in author's save recorded `null` in `sys_metadata.updated_by` / `created_by` and `sys_metadata_history.recorded_by`. `RestServer`'s route recorded the user.
  - **What an operator sees.** Filesystem-backed metadata history and events from this release on no longer name `'fs'` as the writer. A save through the runtime dispatcher records the signed-in user's id, as the REST route does, and a system caller with no user records `null`. Entries written before this release keep what they recorded.
- Updated dependencies [78b1a63]
- Updated dependencies [06cc45d]
- Updated dependencies [7895671]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [56c8844]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [9af0005]
- Updated dependencies [8532783]
- Updated dependencies [e5687cb]
- Updated dependencies [5677add]
- Updated dependencies [58f5c90]
- Updated dependencies [c5b43b6]
- Updated dependencies [8c10776]
- Updated dependencies [430e5f5]
- Updated dependencies [dd29bbe]
- Updated dependencies [105902f]
- Updated dependencies [c2bb302]
- Updated dependencies [8776119]
- Updated dependencies [30ce56e]
- Updated dependencies [df2c551]
- Updated dependencies [adad73f]
- Updated dependencies [d050a8f]
- Updated dependencies [077b75f]
- Updated dependencies [31e7d0b]
- Updated dependencies [2ec6827]
- Updated dependencies [ef1fcb2]
  - @objectstack/metadata-core@18.0.0

## 18.0.0-next.5

### Patch Changes

- Updated dependencies [2ec6827]
  - @objectstack/metadata-core@18.0.0-next.5

## 18.0.0-next.4

### Patch Changes

- Updated dependencies [31e7d0b]
  - @objectstack/metadata-core@18.0.0-next.4

## 18.0.0-next.3

### Patch Changes

- Updated dependencies [105902f]
- Updated dependencies [8776119]
- Updated dependencies [30ce56e]
- Updated dependencies [df2c551]
- Updated dependencies [adad73f]
- Updated dependencies [d050a8f]
- Updated dependencies [077b75f]
  - @objectstack/metadata-core@18.0.0-next.3

## 18.0.0-next.2

### Patch Changes

- Updated dependencies [dd29bbe]
- Updated dependencies [c2bb302]
  - @objectstack/metadata-core@18.0.0-next.2

## 18.0.0-next.1

### Patch Changes

- Updated dependencies [430e5f5]
  - @objectstack/metadata-core@18.0.0-next.1

## 18.0.0-next.0

### Patch Changes

- a3d47c2: fix(metadata-fs, runtime): metadata writes record the acting user's id or nobody, never the label `'fs'`, and a signed-in save through the runtime dispatcher records the user
  
  Clause-②: no
  
  - **What was wrong (filesystem repository).** `FileSystemRepository` named the label `'fs'` as the writer whenever no user was given. That covered every edit it saw on disk, every file it found that no recorded write produced, and an actor-less `put()`, which read back as `'fs'`. `MetadataPlugin` attaches the repository without naming a user, so this happened on every host that boots it. The contract for these fields (`PutOptions.actor`, `MetadataItem.authoredBy`, `MetadataEvent.actor`) is the acting user's id, or `null` for "nobody".
  - **What it does now.** With no user named, the repository records `null`. A write that names a user records that user, and a write that records `null` reads back as `null`. The `fsActor` option keeps its type. When it is set, it is the user id reported for changes the repository did not write itself, and it no longer replaces a writer that a write recorded. Every event still names its origin on `source: 'fs'`, as before.
  - **What was wrong (runtime dispatcher).** `PUT /api/v1/meta/:type/:name` served by the runtime dispatcher (the `@objectstack/hono` catch-all) saved without the caller's identity, so a signed-in author's save recorded `null` in `sys_metadata.updated_by` / `created_by` and `sys_metadata_history.recorded_by`. `RestServer`'s route recorded the user.
  - **What an operator sees.** Filesystem-backed metadata history and events from this release on no longer name `'fs'` as the writer. A save through the runtime dispatcher records the signed-in user's id, as the REST route does, and a system caller with no user records `null`. Entries written before this release keep what they recorded.
- Updated dependencies [06cc45d]
- Updated dependencies [7895671]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [56c8844]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [9af0005]
- Updated dependencies [8532783]
- Updated dependencies [e5687cb]
- Updated dependencies [5677add]
- Updated dependencies [58f5c90]
- Updated dependencies [c5b43b6]
- Updated dependencies [8c10776]
- Updated dependencies [ef1fcb2]
  - @objectstack/metadata-core@18.0.0-next.0

## 17.7.0

### Patch Changes

- 1e4ae08: Provenance comments in `@objectstack/metadata-fs` cite the commit that decided them, not a tracker number that no longer resolves
  
  Clause-②: no
  
  Comments and docblocks in the package cited an issue-tracker number that now answers 404 on GitHub.
  Each one now cites the commit in this repository's history that made the decision it describes. One of
  these docblocks sits on a public method (`FileSystemRepository.close()`), so the reworded text appears in
  the published `index.d.ts` / `index.d.cts` and, because esbuild keeps that docblock, in the JavaScript
  output (`index.js` / `index.cjs`); the sourcemaps do not change.
  
  Comment only: no export, type, error code, status, message text or runtime behaviour changes.
- e1790fd: `FileSystemRepository` hashes each item as its metadata type, so a reorder of an object's `fields` is a change (#21790). A reordered object is written, and an external edit that only reorders `fields` is reported as an update.
  
  Clause-②: yes
  
  Event-log entries written before this release carry the order-blind hash. For an object whose `fields` are not in sorted key order, `get()` and `list()` no longer find that entry until the item next changes. They fall back to the defaults: no parent hash, sequence `0`, the filesystem actor, and the epoch timestamp. The body and the version hash are unaffected.
- Updated dependencies [c98a72d]
- Updated dependencies [83b3d32]
- Updated dependencies [a6a7547]
- Updated dependencies [e83c9f6]
- Updated dependencies [75ddcd1]
- Updated dependencies [e1790fd]
- Updated dependencies [e6dc7a2]
- Updated dependencies [3c7785d]
- Updated dependencies [6dd99b8]
  - @objectstack/metadata-core@17.7.0

## 17.6.0

### Patch Changes

- Updated dependencies [3572916]
- Updated dependencies [3fbf3ca]
- Updated dependencies [f3b16fc]
  - @objectstack/metadata-core@17.6.0

## 17.5.0

### Patch Changes

- Updated dependencies [0283cb9]
- Updated dependencies [134b410]
- Updated dependencies [502f179]
- Updated dependencies [95fb417]
- Updated dependencies [8cbc3c0]
- Updated dependencies [7536721]
- Updated dependencies [e956924]
- Updated dependencies [2bed4c3]
- Updated dependencies [0a56d3b]
- Updated dependencies [cca1dc0]
  - @objectstack/metadata-core@17.5.0

## 17.4.0

### Patch Changes

- c5d6803: Published `.js.map` files no longer embed the complete original source text (`sourcesContent`) — comments included. `sourcemap: true` was esbuild shorthand, and esbuild's own default for `sourcesContent` is `true`; nobody had decided to publish every package's full source (including `@internal`/test-only comments) to npm inside its source maps, it fell out of a default nobody had looked at. Measured before this change: 55 of 57 publishable packages shipped embedded source text, and maps were roughly half of `@objectstack/spec`'s published bytes.
  
  `sourcesContent: false` is now set at one shared place (`scripts/tsup-drop-sources-content.mjs`, wired into every `tsup.config.ts` via tsup's `esbuildOptions` hook — most packages build through the repo-root config directly and pick this up with no config change of their own). `mappings` are untouched, so stack-trace positions still resolve correctly to the original file/line/column; only the embedded source text is gone.
  
  `@objectstack/cli` (built with `tsc`, not `tsup`) never embedded source text to begin with — its maps' `sources` entries point at `src/**` paths that are not part of the published tarball either way. That is not a defect unique to `cli`: every `tsup`-built package's `sources` entries are `../src/**`-relative paths that are equally outside `files: ["dist", …]`, and were merely masked by the embedded content that just stopped shipping. Shipping `src/**` in `files[]` to make `sources` resolve was rejected — it would put most of the removed bytes straight back. So `cli`'s maps are left exactly as `tsc` emits them: this is now the fleet-consistent shape (accurate `mappings`, non-resolving-but-honest `sources` labels, no embedded text), not an outlier.
  
  A new gate, `pnpm check:sourcemap-no-sources-content`, sweeps every built, non-private package's `dist/**/*.map` and fails if any of them carries a non-empty `sourcesContent` array — so a future `tsup.config.ts` that skips the shared hook, or a toolchain upgrade that changes esbuild's default back, is caught rather than silently re-publishing source text.
- Updated dependencies [c5d6803]
- Updated dependencies [4df2a98]
  - @objectstack/metadata-core@17.4.0

## 17.3.0

### Patch Changes

- e7191ce: fix(build): give each `exports` condition its own `types` target in the 28 dual-build packages (#13112)
  
  **Published-surface change, zero runtime change.** No emitted byte moves; what
  moves is which declaration file a resolver READS. Maintainer ruling 2026-08-29
  (decision batch #3, verbatim 「同意」) chose declaring the files over deleting
  them.
  
  ## What was wrong
  
  These 28 packages are `"type": "module"` and dual-built, and each spelled one
  `types` condition as a **sibling** of `import`/`require`:
  
  ```json
  "exports": { ".": {
    "types": "./dist/index.d.ts", "import": "./dist/index.js", "require": "./dist/index.cjs"
  } }
  ```
  
  A sibling `types` answers for **both** conditions, so a CommonJS consumer was
  handed `dist/index.d.ts` — an ES-module declaration, because the package is
  `"type": "module"` — for an entry point it reaches with `require`. Measured with
  `tsc --traceResolution` on a `"type": "commonjs"` fixture at `moduleResolution:
  node16`:
  
  ```
  error TS1479: The current file is a CommonJS module whose imports will produce
  'require' calls; however, the referenced file is an ECMAScript module and cannot
  be imported with 'require'.
  ```
  
  The JavaScript at `dist/index.cjs` loads perfectly (`check:dual-build-cjs-loads`
  has asserted that for months). It is the **types** that told the consumer the
  supported `require` entry point could not be required. The `dist/index.d.cts`
  twin tsup emits beside it — 36 files, 5,517,701 B on this build — was named by
  no condition at all and shipped in every tarball unreachable.
  
  ## What changed
  
  Each condition now names its own declaration, the shape TypeScript documents:
  
  ```json
  "exports": { ".": {
    "import":  { "types": "./dist/index.d.ts",  "default": "./dist/index.js" },
    "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
  } }
  ```
  
  33 entry points across 27 packages, subpaths included. The root `types` field is
  untouched, so `node10` resolvers are unaffected; the `import` condition resolves
  exactly what it resolved before, measured as an unchanged control in the same
  run.
  
  ## `@objectstack/core` is deliberately NOT changed
  
  Splitting a declaration in two makes TypeScript compare it nominally, and
  `ObjectKernel` carries a `private plugins` member that reaches every plugin
  through `PluginContext.getKernel()`. With core split, whole-repo `pnpm build`
  fails in `@objectstack/verify` with 5 × TS2345 ("Types have separate
  declarations of a private property 'plugins'"); with core held back and the
  other 27 split, 71/71 tasks pass. So core keeps the sibling-`types` shape and
  its two `.d.cts` files (220,854 B) stay unreachable, declared as such in
  `check:dual-build-cjs-loads`. Splitting it needs a decision about core's public
  types, not about an exports map.
  
  ## For consumers
  
  - **ESM consumers: nothing changes.** Same declaration file, byte for byte.
  - **CJS consumers under `node16`/`nodenext`: TS1479 goes away** and the
    declarations they get are the ones built for CommonJS.
  - **`node10` / `moduleResolution: node` consumers: nothing changes** — they never
    read `exports`.
  - Nothing is removed: every path that resolved before still resolves.
  
  Packages that are CJS-first (`require` → `./dist/index.js`, no `"type": "module"`)
  were already correct and are untouched — their `dist/index.d.ts` really is the
  CommonJS declaration. Their ESM mirror (an unreachable `.d.mts` under the
  `import` condition) is a separate, larger population and is filed separately per
  the ruling, not fixed here.
  
  `check:dual-build-cjs-loads` grew a fourth invariant (TYPED) that reds on the old
  shape, so the drift cannot return silently.
- a07a831: fix(metadata-fs): declare `startWatcher()`'s chokidar `atomic` option explicitly (#12696)
  
  `FileSystemRepository.startWatcher()` constructed its chokidar watcher with
  `usePolling: true` but never passed `atomic`, leaving it to inherit chokidar's
  default. That default is unconditionally `true` in the installed version
  (chokidar 5.0.0): the defaults literal assigns `atomic: true` *before* the
  caller's options are spread in, so chokidar's own default-correction
  (`if (opts.atomic === undefined) opts.atomic = !opts.usePolling`) can never
  fire — it only runs when `atomic` is literally `undefined` after the merge,
  which it never is. The comment beside that correction ("Editor atomic write
  normalization enabled by default with fs.watch") reads as "off under
  polling"; the actual resolved behaviour was on regardless.
  
  This change passes `atomic: true` explicitly at the call site, with a comment
  explaining why. **Patch, not a behaviour change**: verified at runtime
  (constructing a watcher the way `startWatcher()` does and reading back
  `watcher.options.atomic`) that the resolved value is identical before and
  after — `true` either way, today. The only thing that changes is that the
  value is now DECLARED rather than inherited from an upstream branch that
  cannot execute, so a future chokidar release that fixes the ordering (making
  the correction real) cannot silently flip this repository's watcher to
  `atomic: false` under polling and change behaviour with no diff to review.
  
  Not addressed here (see #12696): whether `atomic: true` (the 100ms
  unlink-coalescing deferral and the `DOT_RE` editor-temp-file matcher it turns
  on) is actually the right value. No evidence surfaced that either has ever
  affected a run; flipping it to `false` is a deliberate behaviour change to a
  live delivery path that needs its own reverse verification, and is out of
  scope for this card.
- 3e8f5b0: The file watcher no longer publishes a `delete` for an item that is still on disk.
  
  A watcher `unlink` is a claim of absence, not absence: chokidar reaches its removal path from failed stats as well as from real removals, so under filesystem pressure it can retire a file that is still there. `FileSystemRepository` published those claims straight through as `delete` events — appended to the change log and broadcast to every subscriber, which drops the item from the metadata registry and the `list()` cache — and the reconciliation sweep then republished the untouched file as a `create`. A failed stat therefore produced a durable delete/create pair for an item nobody removed, with a window in between where live metadata had disappeared.
  
  The removal face now confirms the absence against the disk under the same per-key lock the reconciliation sweep already used for this, and an `unlink` for a path that still exists falls through to the content comparison — so a spurious unlink that arrived alongside a real external edit surfaces as the `update` it always was. Genuine external removals are unaffected and are still published on the first delivery.
- Updated dependencies [54e2d36]
- Updated dependencies [b745157]
- Updated dependencies [d23ebb9]
- Updated dependencies [fa5d137]
- Updated dependencies [e7191ce]
- Updated dependencies [0fd4899]
- Updated dependencies [00d8f65]
- Updated dependencies [200d255]
- Updated dependencies [2852acc]
- Updated dependencies [15d55fb]
- Updated dependencies [15eb2c9]
- Updated dependencies [1272f0a]
- Updated dependencies [d41d166]
- Updated dependencies [5d16379]
  - @objectstack/metadata-core@17.3.0

## 17.2.0

### Patch Changes

- 46644e2: `FileSystemRepository.close()` now terminates every live `watch()` iterator
  instead of leaving it parked (#11127). A consumer holding a `for await` over
  `watch()` at shutdown never saw its loop end — on a repository that was already
  gone.
  
  `close()` retired the chokidar watcher and the resync sweep and stopped there.
  It never reached the event broker, and the broker had no teardown of its own:
  `subscribe`/`unsubscribe` add to and delete from a plain `Set`, and nothing else
  emptied it. Each iterator parks its pending `next()` on a `waiter` that only two
  things can settle — a broker `push`, or the iterator's own terminator, which ran
  from `iterator.return()`/`throw()` and from nowhere else. After `close()` the
  chokidar source was gone so no `push` could arrive, and the subscriber was still
  registered with nothing left to run its terminator.
  
  Unlike the sibling defect in `SysMetadataRepository` (#11021) this was not
  filter-dependent: there was no drain attempt at all, so every subscription shape
  hung, `watch({})` included. Measured before the fix: nine cases —
  `watch({org}, seq)`, `watch({org})`, `watch({})`, a ref-exact filter, a watcher
  over the real chokidar watcher, a watcher with no pull outstanding, four
  concurrent watchers, and the `return()`-symmetry comparison — were all still
  unsettled 2s after `close()`. `MetadataManager.startRepositoryWatch()`, which
  awaits `iter.next()` in a loop, is exactly the shape that hung.
  
  The broker now holds each subscription's terminator next to its event sink, and
  `close()` runs every terminator — the same routine the consumer's own
  `iterator.return()` runs, so a parked `next()` settles with `{ done: true }` and
  no value, and so does every later one. Shutdown is deliberately **not** delivered
  as an event: a synthetic drain event is subject to the very filters `watch()`
  applies to real ones, and delivering an event has never ended an iterator
  (invariant 8, `@objectstack/metadata-core`'s `repository.ts`).
  
  One narrower path is closed with it. `watch()` returns a deferred iterable whose
  subscriber registers only once the eager log read resolves, so a `close()`
  landing inside that window swept a broker the subscription had not yet joined —
  the same forever-parked shape by a different route. `watch()` now carries the
  close generation it was opened under, and a subscription that arrives after a
  shutdown terminates on arrival.
  
  Invariant 8 named `FileSystemRepository` as its one known non-conformance. With
  this change the invariant has no declared exceptions, and its text says so.
- Updated dependencies [8cc8401]
- Updated dependencies [26f3588]
- Updated dependencies [05bc692]
- Updated dependencies [f334d66]
- Updated dependencies [2810695]
  - @objectstack/metadata-core@17.2.0

## 17.1.0

### Patch Changes

- bd2fc8b: fix(metadata-fs): an external write reaches subscribers even when the watcher's single delivery attempt is lost — content-keyed reconciliation behind the poll (#9339)
  
  `FileSystemRepository`'s watcher gave an externally-written file **exactly one**
  chance to be noticed, and losing it was permanent and silent. Under
  `usePolling`, chokidar re-reads a directory only when its stat *strictly*
  advances; an external write advances the type directory's mtime once, so poll
  #2..#N compare an unchanged stat and can never rediscover the file. Measured on
  #9339 with a fault-injection harness: with that single read suppressed, fifteen
  further poll ticks never find the file — a 20s deadline and a 200s deadline buy
  the same one attempt. That is the structural reason behind #7282's empirical
  finding that the event is *"never delivered, not slow"*, and why widening the
  deadline (#7208) and lowering `interval` were both spent before they were tried.
  
  **At least six independent one-shot gates sit on that attempt**, spanning three
  layers — the kernel timestamp (the directory mtime does not strictly advance),
  chokidar's readdir throttle and readdir snapshot, and chokidar's emit gates
  (`_throttle('add')`, a stale `_pendingWrites` entry, the `awaitWriteFinish`
  ENOENT early return). Each produces a byte-identical observable: no event, ever,
  for that path. They are indistinguishable at the point of failure, which is why
  #7282's close — picked from that family — covered one member and reopened.
  
  **The fix does not name a member.** A bounded, content-keyed reconciliation
  sweep runs alongside the watcher and compares what is on disk against `heads`,
  the index that already defines what the repository believes it holds, publishing
  any divergence through the *same* handler the watcher feeds. Its only premise is
  that the bytes on disk stopped matching the index, so it is robust across all six
  by construction — and equally across a seventh nobody has found.
  
  - **Cadence** — one pass over `<root>/<type>/*.json` every 2s (twice the poll
    interval), the same walk `start()` already performs once. Sweeps are chained
    rather than intervalled, so they can never overlap or stack behind a slow
    disk; the timer is `unref`ed and is retired by `close()`; and it is armed only
    alongside the watcher, so a `disableWatch` repository pays nothing.
  - **Exactly-once is preserved.** Suppression stays content-keyed (`#7335`): the
    sweep republishes nothing the watcher already delivered, and recognises this
    repository's own `put()` by content rather than by a clock.
  - **Events are indistinguishable from the fast path** — same `op`,
    `parentHash`, `source: 'fs'` and actor, because they are produced by the same
    code. A subscriber cannot be made to care which path noticed.
  - **A recovered path is re-armed** with the watcher through the seam `put()`
    already uses, so a loss upstream of chokidar's `_handleFile` does not leave
    the file dependent on the sweep forever.
  - `put()`'s existing direct registration (#7336) is unchanged, as are
    `usePolling`, `interval`, and `awaitWriteFinish`.
  
  ⚠️ **Bound on the claim.** The six gates are *forced fault injections*, not the
  CI mechanism, which was never identified and may be a seventh. What is measured
  is that the fix converts **six of six** forced one-shot gates from permanent
  loss to delivery (3/3 runs each), where all six returned an empty event list
  before it. That is not the same statement as "the flake is fixed".
- Updated dependencies [b6c7690]
- Updated dependencies [845e164]
- Updated dependencies [1a7f907]
- Updated dependencies [7fc01db]
  - @objectstack/metadata-core@17.1.0

## 17.0.0

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- a1b66ef: `FileSystemRepository` no longer creates its root directory when it is attached — only when it first writes.

  `start()` used to `mkdir` both `<root>` and `<root>/.objectstack/.log` unconditionally, so merely attaching a repository was a write. Because `MetadataPlugin` attaches one at `<project>/.objectstack/metadata` during every boot, a command that never writes metadata still brought a directory skeleton into existence. The loudest case is `os migrate plan`, a declared dry run: on a project that had never been started it left

  ```
  .objectstack/metadata/.objectstack/.log
  ```

  behind, which also destroyed the one signal — does `.objectstack/` exist? — by which the next command can tell a fresh project from a started one. This is the filesystem half of the same property the database half already covers: a dry run leaves nothing behind.

  Attaching and reading a repository whose root does not exist is now explicitly supported and answers as an empty repository (`get`, `getByHash`, `list`, `history`, `watch`). The root, the type directories and the JSONL change log all appear on the first `put` / `delete`, and nothing about the boot's read-only character changes: no metadata is written that was not written before.

  One behavioural note for direct users of the package: when the root is absent at `start()`, the chokidar watcher is armed by the first write instead, because chokidar cannot watch a path that does not yet exist. A root brought into existence by a third party while the process runs — with this repository never writing — is therefore not picked up until the next `start()`.

- c7e7900: fix(metadata-core,metadata-fs): hash the serialized form, so `put().version` identifies the bytes actually stored (#7856)

  `hashSpec` canonicalised a `Date` to `{}`, because `canonicalize` walked a
  value's own enumerable keys and a `Date` has none. `JSON.stringify` — what every
  repository actually writes — turns the same `Date` into an ISO string. So the
  hash of the in-memory spec and the hash of the bytes on disk were **different
  hashes for the same item**, and the version handed back to a caller did not
  identify what had been stored.

  Measured on `main`, one spec carrying one `Date`:

  ```
  canonicalize(in-memory) : {"createdAt":{},"label":"Home"}
  JSON.stringify (bytes)  : {"label":"Home","createdAt":"2024-01-01T00:00:00.000Z"}
  ```

  `canonicalize` now honours `toJSON` exactly as `JSON.stringify` does —
  consulted once per position, its result serialised as-is and never
  re-consulted — which makes a new guarantee true by construction:

  ```
  canonicalize(x) === canonicalize(JSON.parse(JSON.stringify(x)))
  ```

  **Both repository implementations were wrong, in different places**, which is
  why the fix is one function rather than two patches. `FileSystemRepository`
  broke `put().version === get().hash`: it hashed the spec it was handed, wrote
  `JSON.stringify` of it, and re-hashed the parse on the way back out.
  `InMemoryRepository` broke the repository contract's invariant 4
  (`item.hash === hashSpec(item.body)`): it stores `body` already serialised
  (`clonePlain`) while hashing the in-memory spec, so the item it returns
  disagreed with its own hash. `SysMetadataRepository` inherits the fix through
  the same function.

  Downstream, an incoherent version meant a repository could report an
  `{op:'update', actor:'fs'}` for a file nothing outside the process had touched:
  the head index held a hash the disk could never reproduce, so re-reading one's
  own write looked like somebody else's edit. That surfaces without any watcher —
  a restart rebuilds the index from disk and the version the caller was handed no
  longer matches it.

  **Ordinary specs hash exactly as before, and this is not a migration.** The new
  path diverges only at a position carrying a callable `toJSON`; a graph without
  one is byte-identical through `canonicalize`. Verified against this repository's
  entire checked-in JSON corpus — 1973 files hashed under both the old and the new
  implementation, **0 hashes changed** — and the `hashSpec({})` regression guard
  in `metadata-core` is unmoved. Stored versions for ordinary specs keep their
  meaning. Versions for `toJSON`-carrying specs do change, and those are exactly
  the versions that never identified their stored bytes in the first place.

  Also supported as a consequence: a class instance with a `toJSON` now hashes as
  whatever it serialises to, rather than as its private fields. One without a
  `toJSON` still hashes as its own enumerable keys — which is what
  `JSON.stringify` writes for it.

  The pin is table-driven and lives in the shared repository contract suite, so
  every `MetadataRepository` implementation is held to it: `Date` at a key, `Date`
  under an array index, a class whose `toJSON` yields a string, an object literal
  carrying its own `toJSON`, a nested case, and a plain-JSON control row that
  proves the fix did not simply change every hash.

- a1686f9: fix(metadata-fs): stop suppressing self-writes on a wall clock, so a poll tick can no longer swallow an external edit (#7335)

  `FileSystemRepository` suppressed the watcher event its own `put()`/`delete()`
  was about to produce by adding the path to a `selfWrites` Set and clearing it on
  a fixed `setTimeout(…, 200)`. `handleFsChange` then dropped **any** event for a
  path in that Set, without ever reading what the watcher had observed.

  Under `usePolling: true, interval: 1000` chokidar compares state once per tick,
  so our own write and an external edit landing between two ticks are delivered as
  a **single** event carrying the _external_ content. Dropping that on a timer
  destroyed the only notification the external edit would ever produce — the edit
  was silently lost, and nothing later recovered it. The realistic trigger is a
  `git checkout` or an editor save arriving while the process writes the same item:
  the dev-mode authoring loop.

  **Measured.** The filing recorded 0/360 instrumented iterations reaching the
  window and called it derived rather than observed. That was a sampling artefact:
  the delivery lag of a self-write event is
  `(interval - (writeTime mod interval)) + awaitWriteFinish`, so a _fixed_
  pre-edit sleep phase-locks the poll and pins the lag outside the window
  (measured: 519–585 ms across 25 runs). Randomising the sleep so the lag samples
  `[0, interval)` uniformly, 40 runs:

  | delivery lag | runs | external edit |
  | ------------ | ---- | ------------- |
  | < 200 ms     | 7    | **swallowed** |
  | > 200 ms     | 33   | delivered     |

  A perfect split on the wall-clock boundary — the mechanism, observed.

  **The fix removes the pre-check rather than re-keying it**, because the
  content-keyed suppression it was shadowing already existed one step further
  down and needs no timer:

  - `add`/`change` — `currentHead === hash` drops the event when the bytes on disk
    are the bytes we last published. `put()` sets that head in the same
    continuation as its `rename`, and `awaitWriteFinish` holds any event for a
    further `stabilityThreshold`, so the index is never late.
  - `unlink` — `!currentHead` drops the event when the index already agrees the
    item is gone.

  `delete()` additionally now retires the head **before** it unlinks rather than
  after. `awaitWriteFinish` debounces only `add`/`change`, so that face gets no
  stability cushion between the disk mutation and the event it produces; ordering
  the index update first makes the downstream check a total suppression rather
  than a race against the poll callback. A failed `unlink` restores the head
  before rethrowing, so the error path is unchanged.

  No API or configuration change; the repository publishes strictly more of the
  external edits it was always meant to report.

  One pre-existing limit is now documented rather than altered: identity is judged
  on what round-trips through the file, so a spec whose in-memory form does not
  (a `Date`, which canonicalises to `{}` in memory but to an ISO string once
  written and re-read) is republished as an external `update`. Such a spec already
  fails `put().version === get().hash` independently of the watcher, and the
  200 ms window never covered it either — it expired some 360 ms before the event
  it would have had to catch.

- ab07b53: fix(metadata-fs): register every written path with the watcher, so an item created while chokidar is still scanning is not invisible forever (#7282)

  `FileSystemRepository`'s watcher could go **permanently blind to a single
  item** — external edits to that file produced no `MetadataEvent` for the whole
  life of the process, and nothing recovered short of a restart. The window is a
  race between chokidar's asynchronous initial scan and the repository's own
  first write, and both `start()` (which arms the watcher, after which the caller
  may `put()` on the next tick) and `ensureRoot()` (which arms it in the middle
  of the very first write, #7000) can open it.

  Measured on chokidar 5 with this repository's options (`usePolling`,
  `interval: 1000`):

  1. chokidar reads `<root>/<type>/` and finds it EMPTY — the atomic `rename` in
     `writeJsonAtomic` has not landed yet;
  2. the rename lands, changing the directory's mtime;
  3. chokidar calls `watchFile()` on that directory and libuv takes its polling
     baseline stat, which already reflects step 2.

  The directory's stat then never changes again, so no poll ever fires for it,
  the directory is never re-read, the item file is never added to the watched
  set, and no per-file watcher is created. `getWatched()` reports the type
  directory as `[]` while the file sits in it, and neither `add` nor `change` is
  ever emitted for that path.

  The fix does not widen any timer. The only writer that can be inside that
  window is the repository itself, so `put()` now tells the watcher explicitly
  about the path it created instead of depending on a directory scan that may
  never notice it. Registration is idempotent and emits nothing.

  User-visible effect: `MetadataManager.subscribe()` (and every consumer of
  `repo.watch()`) now reliably sees out-of-process edits — a hand edit, or a
  `git checkout` bringing metadata JSON in — to items written earlier in the same
  process. This was also the cause of four merge-queue ejections across three
  PRs; the two time-based mitigations tried before it (a 20s/25s event deadline
  and a wider pre-edit sleep) could not have worked, because the event was never
  delivered rather than late.

- 684ab22: fix(metadata-fs): the `FileSystemRepository` watcher now sees external edits in the production layout

  `MetadataPlugin` attaches the repository at `<project>/.objectstack/metadata`, and the
  watcher's `ignored` matcher was a bare dotfile regex. chokidar applies that matcher to the
  watched root path itself, not only to entries found underneath it, so the `.objectstack`
  segment of the root matched and the entire watch was inert — `getWatched()` returned `{}`
  and no event ever fired. Hand edits, a `git checkout` that brings metadata JSON in, and any
  other out-of-process writer under `.objectstack/metadata/` were invisible until the next
  `start()`, even though `MetadataManager.setRepository()` is wired to those events and uses
  them to invalidate the registry and the `list()` cache.

  The matcher is now evaluated against the path _relative_ to the watch root, so dot segments
  belonging to the root itself are never considered while dotfiles under the root — including
  the repository's own `.objectstack/` bookkeeping subtree — stay ignored as before.

- Updated dependencies [f5a4ef0]
- Updated dependencies [2e836de]
- Updated dependencies [121852d]
- Updated dependencies [db0d53c]
- Updated dependencies [c7e7900]
- Updated dependencies [72c3c86]
- Updated dependencies [3670cf9]
- Updated dependencies [2d8dba3]
- Updated dependencies [7372d46]
- Updated dependencies [5e247fd]
- Updated dependencies [1a53a02]
- Updated dependencies [a954634]
- Updated dependencies [fda61e4]
- Updated dependencies [db48ad5]
- Updated dependencies [65f184b]
- Updated dependencies [51a587d]
- Updated dependencies [c073b8c]
- Updated dependencies [946a131]
- Updated dependencies [ce92674]
- Updated dependencies [3d4c545]
- Updated dependencies [bb7cb41]
  - @objectstack/metadata-core@17.0.0

## 17.0.0-rc.6

### Patch Changes

- a1b66ef: `FileSystemRepository` no longer creates its root directory when it is attached — only when it first writes.

  `start()` used to `mkdir` both `<root>` and `<root>/.objectstack/.log` unconditionally, so merely attaching a repository was a write. Because `MetadataPlugin` attaches one at `<project>/.objectstack/metadata` during every boot, a command that never writes metadata still brought a directory skeleton into existence. The loudest case is `os migrate plan`, a declared dry run: on a project that had never been started it left

  ```
  .objectstack/metadata/.objectstack/.log
  ```

  behind, which also destroyed the one signal — does `.objectstack/` exist? — by which the next command can tell a fresh project from a started one. This is the filesystem half of the same property the database half already covers: a dry run leaves nothing behind.

  Attaching and reading a repository whose root does not exist is now explicitly supported and answers as an empty repository (`get`, `getByHash`, `list`, `history`, `watch`). The root, the type directories and the JSONL change log all appear on the first `put` / `delete`, and nothing about the boot's read-only character changes: no metadata is written that was not written before.

  One behavioural note for direct users of the package: when the root is absent at `start()`, the chokidar watcher is armed by the first write instead, because chokidar cannot watch a path that does not yet exist. A root brought into existence by a third party while the process runs — with this repository never writing — is therefore not picked up until the next `start()`.

- ab07b53: fix(metadata-fs): register every written path with the watcher, so an item created while chokidar is still scanning is not invisible forever (#7282)

  `FileSystemRepository`'s watcher could go **permanently blind to a single
  item** — external edits to that file produced no `MetadataEvent` for the whole
  life of the process, and nothing recovered short of a restart. The window is a
  race between chokidar's asynchronous initial scan and the repository's own
  first write, and both `start()` (which arms the watcher, after which the caller
  may `put()` on the next tick) and `ensureRoot()` (which arms it in the middle
  of the very first write, #7000) can open it.

  Measured on chokidar 5 with this repository's options (`usePolling`,
  `interval: 1000`):

  1. chokidar reads `<root>/<type>/` and finds it EMPTY — the atomic `rename` in
     `writeJsonAtomic` has not landed yet;
  2. the rename lands, changing the directory's mtime;
  3. chokidar calls `watchFile()` on that directory and libuv takes its polling
     baseline stat, which already reflects step 2.

  The directory's stat then never changes again, so no poll ever fires for it,
  the directory is never re-read, the item file is never added to the watched
  set, and no per-file watcher is created. `getWatched()` reports the type
  directory as `[]` while the file sits in it, and neither `add` nor `change` is
  ever emitted for that path.

  The fix does not widen any timer. The only writer that can be inside that
  window is the repository itself, so `put()` now tells the watcher explicitly
  about the path it created instead of depending on a directory scan that may
  never notice it. Registration is idempotent and emits nothing.

  User-visible effect: `MetadataManager.subscribe()` (and every consumer of
  `repo.watch()`) now reliably sees out-of-process edits — a hand edit, or a
  `git checkout` bringing metadata JSON in — to items written earlier in the same
  process. This was also the cause of four merge-queue ejections across three
  PRs; the two time-based mitigations tried before it (a 20s/25s event deadline
  and a wider pre-edit sleep) could not have worked, because the event was never
  delivered rather than late.

- 684ab22: fix(metadata-fs): the `FileSystemRepository` watcher now sees external edits in the production layout

  `MetadataPlugin` attaches the repository at `<project>/.objectstack/metadata`, and the
  watcher's `ignored` matcher was a bare dotfile regex. chokidar applies that matcher to the
  watched root path itself, not only to entries found underneath it, so the `.objectstack`
  segment of the root matched and the entire watch was inert — `getWatched()` returned `{}`
  and no event ever fired. Hand edits, a `git checkout` that brings metadata JSON in, and any
  other out-of-process writer under `.objectstack/metadata/` were invisible until the next
  `start()`, even though `MetadataManager.setRepository()` is wired to those events and uses
  them to invalidate the registry and the `list()` cache.

  The matcher is now evaluated against the path _relative_ to the watch root, so dot segments
  belonging to the root itself are never considered while dotfiles under the root — including
  the repository's own `.objectstack/` bookkeeping subtree — stay ignored as before.

- Updated dependencies [121852d]
- Updated dependencies [5e247fd]
- Updated dependencies [1a53a02]
- Updated dependencies [a954634]
- Updated dependencies [3d4c545]
- Updated dependencies [bb7cb41]
  - @objectstack/metadata-core@17.0.0-rc.6

## 17.0.0-rc.5

### Patch Changes

- @objectstack/metadata-core@17.0.0-rc.5

## 17.0.0-rc.4

### Patch Changes

- Updated dependencies [db0d53c]
- Updated dependencies [72c3c86]
- Updated dependencies [51a587d]
- Updated dependencies [946a131]
  - @objectstack/metadata-core@17.0.0-rc.4

## 17.0.0-rc.2

### Patch Changes

- Updated dependencies [65f184b]
- Updated dependencies [ce92674]
  - @objectstack/metadata-core@17.0.0-rc.2

## 17.0.0-rc.1

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- Updated dependencies [f5a4ef0]
- Updated dependencies [2e836de]
  - @objectstack/metadata-core@17.0.0-rc.1

## 17.0.0-rc.0

### Patch Changes

- Updated dependencies [db48ad5]
- Updated dependencies [c073b8c]
  - @objectstack/metadata-core@17.0.0-rc.0

## 16.1.0

### Patch Changes

- @objectstack/metadata-core@16.1.0

## 16.0.0

### Patch Changes

- Updated dependencies [62a2117]
- Updated dependencies [06cb319]
  - @objectstack/metadata-core@16.0.0

## 16.0.0-rc.1

### Patch Changes

- Updated dependencies [62a2117]
  - @objectstack/metadata-core@16.0.0-rc.1

## 16.0.0-rc.0

### Patch Changes

- Updated dependencies [06cb319]
  - @objectstack/metadata-core@16.0.0-rc.0

## 15.1.1

### Patch Changes

- @objectstack/metadata-core@15.1.1

## 15.1.0

### Patch Changes

- @objectstack/metadata-core@15.1.0

## 15.0.0

### Patch Changes

- @objectstack/metadata-core@15.0.0

## 14.8.0

### Patch Changes

- @objectstack/metadata-core@14.8.0

## 14.7.0

### Patch Changes

- @objectstack/metadata-core@14.7.0

## 14.6.0

### Patch Changes

- @objectstack/metadata-core@14.6.0

## 14.5.0

### Patch Changes

- @objectstack/metadata-core@14.5.0

## 14.4.0

### Patch Changes

- Updated dependencies [7953832]
  - @objectstack/metadata-core@14.4.0

## 14.3.0

### Patch Changes

- @objectstack/metadata-core@14.3.0

## 14.2.0

### Patch Changes

- @objectstack/metadata-core@14.2.0

## 14.1.0

### Patch Changes

- @objectstack/metadata-core@14.1.0

## 14.0.0

### Patch Changes

- @objectstack/metadata-core@14.0.0

## 13.0.0

### Patch Changes

- @objectstack/metadata-core@13.0.0

## 12.6.0

### Patch Changes

- @objectstack/metadata-core@12.6.0

## 12.5.0

### Patch Changes

- @objectstack/metadata-core@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
  - @objectstack/metadata-core@12.4.0

## 12.3.0

### Patch Changes

- @objectstack/metadata-core@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [da807f7]
  - @objectstack/metadata-core@12.2.0

## 12.1.0

### Patch Changes

- @objectstack/metadata-core@12.1.0

## 12.0.0

### Patch Changes

- @objectstack/metadata-core@12.0.0

## 11.10.0

### Patch Changes

- @objectstack/metadata-core@11.10.0

## 11.9.0

### Patch Changes

- @objectstack/metadata-core@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/metadata-core@11.8.0

## 11.7.0

### Patch Changes

- @objectstack/metadata-core@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/metadata-core@11.6.0

## 11.5.0

### Patch Changes

- @objectstack/metadata-core@11.5.0

## 11.4.0

### Patch Changes

- @objectstack/metadata-core@11.4.0

## 11.3.0

### Patch Changes

- @objectstack/metadata-core@11.3.0

## 11.2.0

### Patch Changes

- @objectstack/metadata-core@11.2.0

## 11.1.0

### Patch Changes

- @objectstack/metadata-core@11.1.0

## 11.0.0

### Patch Changes

- Updated dependencies [4d99a5c]
  - @objectstack/metadata-core@11.0.0

## 10.3.0

### Patch Changes

- @objectstack/metadata-core@10.3.0

## 10.2.0

### Patch Changes

- @objectstack/metadata-core@10.2.0

## 10.1.0

### Patch Changes

- @objectstack/metadata-core@10.1.0

## 10.0.0

### Patch Changes

- @objectstack/metadata-core@10.0.0

## 9.11.0

### Patch Changes

- @objectstack/metadata-core@9.11.0

## 9.10.0

### Patch Changes

- @objectstack/metadata-core@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/metadata-core@9.9.1

## 9.9.0

### Patch Changes

- @objectstack/metadata-core@9.9.0

## 9.8.0

### Patch Changes

- @objectstack/metadata-core@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/metadata-core@9.7.0

## 9.6.0

### Patch Changes

- @objectstack/metadata-core@9.6.0

## 9.5.1

### Patch Changes

- @objectstack/metadata-core@9.5.1

## 9.5.0

### Patch Changes

- @objectstack/metadata-core@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [fef38ec]
  - @objectstack/metadata-core@9.4.0

## 9.3.0

### Patch Changes

- @objectstack/metadata-core@9.3.0

## 9.2.0

### Patch Changes

- @objectstack/metadata-core@9.2.0

## 9.1.0

### Patch Changes

- @objectstack/metadata-core@9.1.0

## 9.0.1

### Patch Changes

- @objectstack/metadata-core@9.0.1

## 9.0.0

### Patch Changes

- @objectstack/metadata-core@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/metadata-core@8.0.1

## 8.0.0

### Patch Changes

- @objectstack/metadata-core@8.0.0

## 7.9.0

### Patch Changes

- @objectstack/metadata-core@7.9.0

## 7.8.0

### Patch Changes

- @objectstack/metadata-core@7.8.0

## 7.7.0

### Patch Changes

- Updated dependencies [764c747]
  - @objectstack/metadata-core@7.7.0

## 7.6.0

### Patch Changes

- @objectstack/metadata-core@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/metadata-core@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/metadata-core@7.4.1

## 7.4.0

### Patch Changes

- @objectstack/metadata-core@7.4.0

## 7.3.0

### Patch Changes

- @objectstack/metadata-core@7.3.0

## 7.2.1

### Patch Changes

- @objectstack/metadata-core@7.2.1

## 7.2.0

### Patch Changes

- @objectstack/metadata-core@7.2.0

## 7.1.0

### Patch Changes

- @objectstack/metadata-core@7.1.0

## 7.0.0

### Patch Changes

- @objectstack/metadata-core@7.0.0

## 6.9.0

### Patch Changes

- @objectstack/metadata-core@6.9.0

## 6.8.1

### Patch Changes

- @objectstack/metadata-core@6.8.1

## 6.8.0

### Patch Changes

- @objectstack/metadata-core@6.8.0

## 6.7.1

### Patch Changes

- @objectstack/metadata-core@6.7.1

## 6.7.0

### Patch Changes

- @objectstack/metadata-core@6.7.0

## 6.6.0

### Patch Changes

- @objectstack/metadata-core@6.6.0

## 6.5.1

### Patch Changes

- @objectstack/metadata-core@6.5.1

## 6.5.0

### Patch Changes

- @objectstack/metadata-core@6.5.0

## 6.4.0

### Patch Changes

- @objectstack/metadata-core@6.4.0

## 6.3.0

### Patch Changes

- @objectstack/metadata-core@6.3.0

## 6.2.0

### Patch Changes

- @objectstack/metadata-core@6.2.0

## 6.1.1

### Patch Changes

- @objectstack/metadata-core@6.1.1

## 6.1.0

### Patch Changes

- @objectstack/metadata-core@6.1.0

## 6.0.0

### Patch Changes

- @objectstack/metadata-core@6.0.0

## 5.2.0

### Patch Changes

- Updated dependencies [bab2b20]
  - @objectstack/metadata-core@5.2.0

## 5.1.0

### Patch Changes

- 75f4ee6: feat(metadata): introduce `executionPinned` capability for runtime version pinning (ADR-0009)

  Adds a new capability flag on the metadata type registry so that types whose runtime
  transaction rows reference a specific historical version (flow, workflow, approval)
  get unified pinning behavior — instead of every business table re-implementing its
  own snapshot column.

  - `MetadataTypeRegistryEntrySchema` gains `executionPinned: boolean`, enforced
    invariant `executionPinned ⇒ supportsVersioning`.
  - `flow`, `workflow`, `approval` flipped to `executionPinned: true`. `approval`
    also corrected to `supportsVersioning: true` (it was wrongly `false`).
  - `MetadataRepository.getByHash(ref, hash)` added to the interface. Production
    implementation in `SysMetadataRepository` resolves historical bodies through
    `sys_metadata_history` keyed by `(organization_id, type, name, checksum)`.
    In-memory and FS repositories serve HEAD-only matches.
  - `sys_metadata_history` gains an index on `(organization_id, type, name, checksum)`
    to keep hash lookups O(log n).
  - `HistoryCleanupManager` skips pinned types entirely (both age-based and
    count-based retention) — pinned-type history must never be GC'd.

  See `docs/adr/0009-execution-pinned-metadata.md` for full rationale and the
  list of rejected alternatives (no shared snapshot table, no inlined snapshot column).

- Updated dependencies [75f4ee6]
  - @objectstack/metadata-core@5.1.0

## 5.0.0

### Minor Changes

- 5e9dcb4: **BREAKING — metadata: remove `project` and `branch` from `MetaRef`**

  The metadata layer no longer models project or branch. Customisation is now
  scoped purely to **organisation**. Project remains exclusively as an artifact
  packaging concept (the `objectstack.json` bundle envelope); branching is left
  to Git.

  What changed:

  - `MetaRef` is now `{ org, type, name, version? }` (was
    `{ org, project, branch, type, name, version? }`). `refKey()` is the two
    segment string `${org}/${type}/${name}` (was five segments).
  - `MetadataItem.seq` is monotonic **per org** (was per branch).
  - `BranchRef`, `MergeStrategy`, `MergeResult` types and the optional
    `fork`/`merge` methods on `MetadataRepository` are removed.
  - `ListFilter` / `WatchFilter` / `HistoryOptions` no longer accept `project`
    or `branch`.
  - `FileSystemRepository` disk layout simplified to
    `<root>/<type>/<name>.json` (was `<root>/<project>/<branch>/<type>/<name>.json`);
    change-log path is now `.objectstack/.log/main.jsonl` regardless of any
    branch concept. Constructor no longer accepts `project` / `branch`.
  - `SysMetadataRepository`: removed `projectLabel` / `branchLabel` options;
    the `sys_metadata` schema's `project_id` / `branch` columns (if present)
    are ignored. A future major release will `DROP` them.
  - `MetadataManager.setRepository(repo, opts)` no longer takes an opts object
    with `branch`.

  Migration:

  ```diff
  -const ref = { org: 'acme', project: 'crm', branch: 'main', type: 'view', name: 'home' };
  +const ref = { org: 'acme', type: 'view', name: 'home' };

  -new FileSystemRepository({ root, org: 'acme', project: 'crm', branch: 'main' });
  +new FileSystemRepository({ root, org: 'acme' });
  ```

  Existing `sys_metadata` rows continue to load; the deprecated columns are
  ignored at read time.

- 32ce912: Add `@objectstack/metadata-fs` — Node-only `FileSystemRepository`
  implementation of the M0 Repository contract.

  Layout:

  ```
  <root>/
    <type>/<name>.json          # canonical body (atomic rename writes)
    .objectstack/.log/<branch>.jsonl   # append-only change log
  ```

  Features:

  - All 17 contract tests pass (`singleBranch: true`).
  - Per-key serialization via `KeyedMutex`.
  - Atomic writes via tmpfile + rename.
  - Heads and `seq` recovered from the JSONL log on `start()` — survives
    process restart.
  - chokidar watcher translates external edits (e.g. VSCode saves) into
    `MetadataEvent`s with `source: 'fs'`.
  - Self-write suppression: 200ms window prevents the watcher from
    re-emitting events for files we wrote ourselves.
  - Manual `AsyncIterator` for `watch()` to mirror the in-memory pattern.

  Also (`metadata-core`):

  - Add `singleBranch` option to `runRepositoryContractTests` so
    single-branch backends (like the FS one) skip the cross-branch test.
  - Switch tsup `splitting: true` so `index.js` and `testing.js` share a
    single `ConflictError` class identity (was double-bundled before).

  See ADR-0008 §10 PR-4.

### Patch Changes

- 96ad4df: Fix dev-mode HMR data-reload for `*.view.ts` / `*.flow.ts` source-file edits.

  Three coordinated fixes close the long-standing gap where editing a
  declarative-metadata source file in dev (e.g. `case.view.ts`) would
  recompile `dist/objectstack.json` but the running server kept serving
  the stale boot-time value:

  1. **`@objectstack/objectql`** — `ObjectStackProtocolImplementation.getMetaItem`
     now consults `MetadataService` (HMR-aware) **before** the in-memory
     `SchemaRegistry` (boot-time cache). Previously the registry shadowed
     freshly-registered values: `manager.register('view','case',newDef)`
     updated MetadataManager but `getMetaItem` returned the stale registry
     copy because step 2 (registry) ran before step 3 (service). Reordered
     to "1. sys_metadata overlay → 2. MetadataService → 3. SchemaRegistry".

  2. **`@objectstack/runtime`** — `createStandaloneStack` now enables the
     `MetadataPlugin` artifact-file watcher in non-production environments
     (`NODE_ENV !== 'production'`). Previously hard-coded to `watch: false`,
     leaving nothing watching `dist/objectstack.json` when the CLI dev mode
     recompiled it.

  3. **`@objectstack/metadata`** & **`@objectstack/metadata-fs`** — Both
     chokidar watchers now use `usePolling: true` to avoid `fs.watch`
     EMFILE on macOS / busy dev hosts where the native file-descriptor
     pool can be exhausted by other long-running node processes.

  With these three changes:

  - CLI edits source → recompile artifact (~400ms)
  - Server's polling chokidar detects artifact change → `_loadFromLocalFile`
  - `_loadFromLocalFile` calls `manager.register(type, name, item)`
  - MetadataService now has the fresh value
  - Read path returns the fresh value via the new step-2 lookup
  - Studio SSE listeners re-render

- Updated dependencies [5e9dcb4]
- Updated dependencies [4150fe4]
- Updated dependencies [8337cdb]
- Updated dependencies [58835a6]
- Updated dependencies [8cc30b4]
- Updated dependencies [32ce912]
  - @objectstack/metadata-core@5.0.0
