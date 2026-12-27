---
"@objectstack/docs": patch
---

objectstack.ai/docs describes the latest release

Clause-②: no
Metadata-protocol: none

The whole of objectstack.ai, its text and its site code, is built from the tag of the version npm serves as `latest`, so the docs are the ones an install of that version has. A new release is on the site at the next scheduled run. When npm does not answer or the release has no tag, the site stays as it is. Links to the reference pages and the schemas on GitHub lead to the same tag. A change on `main` is on the site after the next release; until then its text is `content/docs` on GitHub.

A build of the docs app has no default version any more: `OS_DOCS_CHANNEL=next` (what `main` is) or `OS_DOCS_CHANNEL=released` has to be set, in `apps/docs/vercel.json`'s command too. `pnpm docs:dev` still says `next` by itself.
