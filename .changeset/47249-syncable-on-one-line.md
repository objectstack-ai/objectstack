---
"@objectstack/cli": patch
---

fix(cli): a package with `syncable: true` on one line with other keys is found

Clause-②: yes (widening)
Metadata-protocol: none

`os validate`, `os push`, `os pull` and `os generate` found a syncable package by the text `syncable: true` at the start of a line. A manifest written on one line was not found: `os validate` passed without a word about the package, and `os push` with no id said that the project has none. They now read the key as code, however the file is laid out. The words in a comment or in a string still do not count.
