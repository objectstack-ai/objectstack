---
'@objectstack/cli': patch
---

fix(cli): `os start` and `os dev` no longer exit 0 when the server was killed

Clause-②: no
Metadata-protocol: none

When the server process is ended by a signal nobody asked for, `os start` and `os dev` now exit with 128 plus the number of the signal: 137 when the system kills the server for lack of memory (SIGKILL), 139 for a segmentation fault (SIGSEGV). They used to exit 0, so a supervisor that restarts only failures (`restart: on-failure`, `Restart=on-failure`) took the kill for a normal end and left the server down.

A stop you ask for still exits 0: `docker stop`, Ctrl+C, or `kill` on `os start`. A server that ends by itself still passes on its own exit code. `os dev --fresh` still answers Ctrl+C with 130 and SIGTERM with 143.
