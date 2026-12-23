---
'@objectstack/runtime': patch
---

fix(runtime): the start-up log names a stored form that cannot be read, and the command that lists it

Clause-②: no
Metadata-protocol: none

When the database holds a stored view whose form content cannot be read, the public links it names stay closed. `os start`, `os serve` and `os dev` now say so once at `error` during start-up: the row, the links it closes, how to open them again, and `os migrate stored-forms`. Until now the line appeared only after somebody opened a public form. A server with no such row prints nothing new. If the stored forms cannot be read at start-up, the server starts anyway and logs one warning.
