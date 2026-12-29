---
'@objectstack/cli': patch
---

fix(cli): `os start` no longer keeps hundreds of MB beside the server it started

Clause-②: no
Metadata-protocol: none

`os start` loads the whole CLI, prepares the boot, starts `serve` and then only waits for it. It used to wait in the process that had loaded everything, about 450 MB resident for the life of the server. It now hands the waiting to a small process, about 45 MB, that takes its place under the same process id with the same input and output.

Stopping, signals and exit codes are as before. In a process list the entry still shows the command as it was typed (`… os start --port 8080`), after the path of the file that does the waiting.

On Windows, and on Node 22 before 22.15, a process cannot be replaced, and `os start` waits in the process it is in, as before.
