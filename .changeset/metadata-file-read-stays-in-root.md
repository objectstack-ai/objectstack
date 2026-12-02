---
'@objectstack/metadata': patch
'@objectstack/metadata-fs': patch
---

fix(metadata): a metadata file read or written by name stays inside the loader's root

Clause-②: no
Metadata-protocol: none

The filesystem metadata loader and the file-system metadata repository now read and write an item by name only under their own `ROOT/TYPE/` directory. A type must be one plain directory name, and a name may contain `/` to reach a nested file under its type directory, but neither may be empty, absolute, or contain a backslash, a NUL character, or a `.` or `..` segment. A read by such a name is answered as not found, the same answer as for a missing item. A save by such a name is refused before anything is written. An explicit `path` passed to `FilesystemLoader.save()` is still used as given.
