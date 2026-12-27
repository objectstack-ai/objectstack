---
'@objectstack/cli': patch
'@objectstack/runtime': patch
'@objectstack/verify': patch
---

feat(cli,runtime): a failed `handler` from `logic/` is traced to its file and line

Clause-②: yes
Metadata-protocol: none

`os build` now writes the source map of each `handler` function it bundles to `dist/body-maps/`, beside the artifact and never in it: the artifact is the same, byte for byte. With `NODE_ENV=development` (`os dev`, and `bootStack` over a built artifact) the `[BodyRunner]` log line of a body that failed names the file and line it was written on, in `source`: `src/logic/price.ts:12:9 (called from src/logic/stock.ts:30:3)`.

A production log has no maps to read, so its line carries `checksum`, the start of the body's sha256, and the new command `os locate server.log` (or a log piped into `os locate`) finds the map by it and prints the files and lines. It reads the maps beside `dist/objectstack.json`; `--artifact` names another build. Each build replaces the maps of the one before, so keep `dist/body-maps/` with a release, or build that release again.

API answers and stored runs are unchanged. A body written as text keeps the line of its own text.
