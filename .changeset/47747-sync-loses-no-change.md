---
"@objectstack/cli": patch
---

fix(cli): `os pull` and `os push` keep what changes around them while they run

Clause-②: no
Metadata-protocol: none

- `os pull` wrote over a file that was saved while it ran. It now reads the folder again right before it writes, and works the pull out again when a file changed. After three tries it stops with nothing written.
- The record of the last sync counts only for the database it was made with. When another database answered at the same address, or an older copy of it, its older version passed for a change made on the server, and `os pull` wrote it over newer files. Both commands now go on as with no record there: they stop when the two sides differ, and say why.
- A push that was cut off, for example by a server restart, no longer stops the pushes after it. What it published is recorded as synced, and the drafts it left are taken over, or taken back when the files no longer ask for them. A draft that somebody edited since stays theirs.
