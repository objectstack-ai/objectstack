---
'@objectstack/runtime': patch
---

fix(runtime): the place of a failed script is right also after an emoji on its line

Clause-②: no
Metadata-protocol: none

When a bundled hook, action, job or flow script failed, `os locate` and `os run` could name a wrong column or line if an emoji stood before the place on its line. The column in the server's log line (`at`) now counts as an editor and a source map do, so both commands and the development log name the same place. Without an emoji on the line the column is the same as before. A log written by an older server is read as before.
