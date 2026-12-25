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

Before it answers `proven` or `complete` for a service that pages by number, the test read now makes one more call, at most three in all, and compares page 1 with what the service sends when no page is named. Only a test without `paging` whose first answer says that it is everything still ends after one call; Studio then sends the test again with the `paging` it found, and that one is compared. Where the first records are not on page 1 it answers `zero_based`, also when the request names the `paging` itself, and Studio does not go on. An `offset` that the test found by itself is compared in the same way: `unknown` where offset 0 does not hold the first records, `second_page_failed` where the service refuses it. A cursor and an `offset` named in the request are tested as before.

A sync that was set up on such a service before this fix still leaves out its first page: test its source again, and page it by `offset` if the service takes one.
