---
"@objectstack/docs": patch
---

objectstack.ai/docs describes the latest release, and what is on `main` moves to the next docs

Clause-②: no
Metadata-protocol: none

The docs site is built twice. objectstack.ai takes its text and its reference pages from the tag of the version npm serves as `latest`, so they are the ones an install of that version has. A new release is on the site at the next scheduled run. When npm does not answer or the release has no tag, the site stays as it is. Links to the reference pages and the schemas on GitHub lead to the same tag. The next docs are built from `main` at their own address, and search engines are told not to index them.

Every page links to the same page in the other version, or to that version's start page when it has no such page. An address that exists only in the next docs answers on objectstack.ai with a page that says so and leads there.

A build of the docs app has no default channel any more: `OS_DOCS_CHANNEL=next` or `OS_DOCS_CHANNEL=released` has to be set, in `apps/docs/vercel.json`'s command too. `pnpm docs:dev` still says `next` by itself.
