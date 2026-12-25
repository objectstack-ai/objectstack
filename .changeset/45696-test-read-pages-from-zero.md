---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
'@object-ui/i18n': patch
---

fix(automation): the test read of a sync source sees a service that counts its pages from 0

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill teaches the test read; `content/docs/automation/jobs.mdx` does and is updated here

A sync asks a web service for page 1 first. A service that counts its pages from 0, and says so nowhere in its answer, was reported `proven` or `complete` by the test read (`POST /api/v1/automation/_source-trial`, **Test read** in Studio), and every sync then left out its first page, or read nothing, and ended as succeeded.

Before it answers `proven` or `complete`, the test read now makes one more call, at most three in all, and compares page 1 with what the service sends when no page is named. Where the first records are not on page 1 it answers `zero_based`, also when the request names the `paging` itself, and Studio does not go on. A guessed `offset` that the service cannot start at 0 is answered `unknown`.

A sync that was set up on such a service before this fix still leaves out its first page: test its source again, and page it by `offset` if the service takes one.
