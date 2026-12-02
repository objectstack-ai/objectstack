---
'@objectstack/metadata': patch
'@objectstack/metadata-fs': patch
---

fix(metadata): a metadata file read or written by name stays inside the loader's root

Clause-②: no
Metadata-protocol: none

The filesystem metadata loader and the file-system metadata repository read and write an item by name only under the directory of its type inside their root:

- A type is one directory name with no glob characters. A name may contain `/` to reach a nested file under its type directory.
- No part of a type or name may be empty, absolute, contain a backslash or NUL, begin with `.`, consist only of dots and spaces, or be `node_modules`.
- A file is read only at its real path, and only when that path is inside the root after symbolic links are followed. A file is written only in a directory that is inside the root after symbolic links are followed.
- A `NodeMetadataManager` that has a type registry reads a directory as metadata only for a type it knows exactly: a declared type or one it holds items of. A manager with no type registry reads every type. The new `filesystemLoader: false` option makes it read no metadata files at all.
- `MetadataPlugin` with an `artifactSource` and no source-file watcher reads no metadata files under `rootDir`. Its metadata comes from the artifact.

A read that breaks these rules is answered as not found, the same as a missing item. A by-name save that breaks them is refused before anything is written. An explicit `path` passed to `FilesystemLoader.save()` is used as given.
