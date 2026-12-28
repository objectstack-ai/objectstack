---
"@objectstack/cli": patch
---

feat(cli): `os pull` brings Studio's changes into a syncable package's files

Clause-②: no
Metadata-protocol: none

`os pull [ID]` reads a package that declares `syncable: true` from a running server and writes what people changed there into its files in `packages/ID/` (ADR-0171). It covers objects with their fields, list views, apps and translations.

- Only the change is written, in place: comments, order and formatting stay, and a new item becomes a new file.
- A change made on both sides is merged as git merges it. The same place changed twice is left in the file with git conflict marks, and the command exits `1`.
- A package made in Studio is written as a new folder and marked `syncable: true` on the server.
- The files are read as data and never run. Anything that is not data is named with its file and line before anything is written.

Nothing changes for a package that does not declare the key. Nothing to migrate.
