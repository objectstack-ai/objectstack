---
'@objectstack/cli': patch
---

fix(cli): `os build` and `os init` print an information finding as information, not as a warning

Clause-②: no
Metadata-protocol: none

An author-time finding graded `info`, such as an approval step that only a position can answer, asks nothing of the author. `os validate` printed it under `ℹ`; `os build` and `os init` printed it under `⚠`, and the closing line of `os build` counted it as a warning. Both now use `ℹ`, and `os build` closes with one line for the warnings and one for the notes. The `--json` payload and the exit codes do not change.
