---
"@objectstack/docs": patch
---

Every page of the docs site says which version it describes

Clause-②: no
Metadata-protocol: none

objectstack.ai/docs is built from `main`, so it describes changes that are not in the release a reader can install, and no page said so. A line above each page title now reads "This is the development version. The latest release is 19.0.0; some of this may not be in your install.", and the number links to that version on npm. The Markdown of each page, `/llms.txt`, `/llms-full.txt` and a `docs-version` meta tag carry the same sentence.

A build of the docs app now needs `OS_DOCS_CHANNEL=next` or `OS_DOCS_CHANNEL=released` and stops without it. `apps/docs/vercel.json` says `next` for the deployment and for CI. The release number is read from the newest stable heading of `packages/spec/CHANGELOG.md`.
