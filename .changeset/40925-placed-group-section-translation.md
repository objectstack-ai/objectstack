---
'@objectstack/lint': patch
'@objectstack/spec': patch
---

fix(lint): `os validate` accepts a translation for a field group an object extension places

Clause-②: yes (widening)
Metadata-protocol: none

A package that extends another package's object and adds a field group to it through `place` (`objectExtensions[].place[].group`) can now translate that group's heading at `objects.OBJECT._sections.GROUP`. The registry already serves the placed group and the console already reads that key for its heading, but `os validate` refused the translation as pointing at a section nothing declares, so the author had to drop it or ship with a red validate. A section key that neither the object nor any of its extensions declares is still refused. The v19 forms move no longer lists such a translation as a leftover of a deleted record form either. No metadata changed. Nothing to migrate.
