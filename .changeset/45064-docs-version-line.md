---
"@objectstack/docs": patch
---

Every page of the docs site says which version it describes

Clause-②: no
Metadata-protocol: none

No page said which version it describes. From this release on, a line above each page title reads "This is version X.Y.Z, the latest release.", and the number links to that version on npm. The Markdown of each page, `/llms.txt`, `/llms-full.txt` and a `docs-version` meta tag carry the same sentence. A build of `main`, which is not published, says that it is the development version.

The release number is read from the newest stable heading of `packages/spec/CHANGELOG.md`.
