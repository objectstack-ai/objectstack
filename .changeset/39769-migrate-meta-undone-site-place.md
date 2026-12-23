---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --write` says where each change is that it could not keep

Clause-②: no
Metadata-protocol: none

`--write` writes each change it can trace into your source files, then runs the migration again to check them. When that check did not agree with a change, or when the whole write was undone or refused, the change was handed back to you without its file and line, although the command knew both.

- **Text output:** a change the check put back is listed with `at FILE:LINE`. When every file was restored, or nothing was written, the command now lists each place it planned to edit, with its file and line.
- **`--json`:** such an entry of `write.manual`, and `write.range` when the declared protocol range is left to you for the same reason, carries two new optional members, `file` and `line`. A change the command never found a place for carries neither, and no other member changes.

The line is the one in the file as it was before the write.
