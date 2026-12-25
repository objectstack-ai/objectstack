---
'@objectstack/cli': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata': patch
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
'create-objectstack': patch
---

feat(cli): Studio can keep a new application package in the project's files (`os dev --studio-files`)

Clause-②: yes (widening)
Metadata-protocol: none

`os dev --studio-files`, off by default. Without it, a package created in Studio is stored in the database as before. No other command has the switch.

With it, in a project made by `create-objectstack`:

- **Creating a package in Studio** writes `packages/ID/index.ts`. The project loads it with no edit to `objectstack.config.ts`.
- **Publishing** writes one file for each object, list view and app that changed, removes the file of a deleted one, and stores no published definition in `sys_metadata`. The build judges the change before a file is written. When it refuses, the publish answers with its message, no file changes and the drafts stay.
- **The running server serves the files.** A publish, or an edit made by hand, is served with no restart and the records are kept.
- **`os build`** includes the package.

Refused, naming the item or the file: another metadata type; a file changed since the draft was opened; a file that holds more than plain values; an object file that does not use `ObjectSchema.create({ … })`, the shape Studio writes. Deleting or renaming the whole package is refused as well: change its files. Disabling it works as before.

**A package folder is part of the project, with or without the switch.** `packages/ID/index.ts` that ends in `export default defineStack({ manifest: { id: 'ID', … } })` is loaded by `os build`, `os validate`, `os dev`, `os serve` and the other commands that read `objectstack.config.ts`, and `os dev` rebuilds when it changes. Loading it with no line in the config is new, so an error in such a package now fails the build as an error in the config does. `os build` and `os dev` name each such folder the config does not import (`packageFolders` in `os build --json`; `os dev` also at each rebuild while it runs). If you have one and do not want it in the project, rename it.

Any other folder there is left out and the project builds as before. The declaration is read from the text, so no code of a folder that is left out runs. A folder named like a package id (`packages/com.acme.old`) gets a warning when its `index.ts` declares another id or no package, or when `objectstack.config.ts` exports a plain object instead of what `defineStack` returns. `packages/web` is not looked at, and a file the config already imports is not loaded twice.

For a host: `@objectstack/metadata-protocol` exports `PackageSourceFiles`, the contract of a store that keeps published definitions outside `sys_metadata`, and `PackageSourceRefusal`. `@objectstack/metadata` registers the `artifact-reload` service on a server that runs from a local artifact file: it reloads the artifact and answers when the server serves it.
