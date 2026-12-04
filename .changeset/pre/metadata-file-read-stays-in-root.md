---
'@objectstack/metadata': patch
'@objectstack/metadata-fs': patch
---

fix(metadata): metadata is served from the compiled artifact and stored metadata, and a metadata file read or written by name stays inside the loader's root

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
