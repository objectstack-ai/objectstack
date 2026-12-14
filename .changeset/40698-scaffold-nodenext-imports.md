---
'create-objectstack': patch
'@objectstack/cli': patch
---

fix(scaffold): a new project type-checks under NodeNext module resolution

Clause-②: no
Metadata-protocol: none

A project made by `npm create objectstack` (the Starter or `-t blank`) or by `objectstack init` (every template) now passes `tsc --noEmit` when you move its `tsconfig.json` to `"module": "NodeNext"` and `"moduleResolution": "NodeNext"`, the resolution plain Node ESM uses. It still passes under the `bundler` resolution the scaffolded `tsconfig.json` declares.

Before, a fresh Starter failed with 19 errors under NodeNext, every one in a file the scaffolder wrote: `objectstack.config.ts` imported each `src/` directory as a directory (`./src/objects`), and the starter test imported without file extensions (`./objectstack.config`). NodeNext refuses both. `objectstack init` wrote the same shapes into its config, its starter test, its starter app and its barrels.

Every relative import the two scaffolders write now names the file with a `.js` extension: `./src/objects/index.js`, `./objectstack.config.js`, `./main.app.js`, the shape the `src/` barrels already used. When `objectstack generate` reports that a new file is not wired into the config, the import line it prints to paste is in the same shape (`import * as views from './src/views/index.js';`).

Existing projects are not changed. To make one type-check under NodeNext, add `/index.js` to each directory import in `objectstack.config.ts` and `.js` to each extensionless relative import. Both spellings keep working under `bundler`. Nothing to migrate.
