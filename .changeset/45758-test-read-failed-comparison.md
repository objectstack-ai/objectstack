---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
'@objectstack/client': patch
---

fix(automation): a test read of a sync source no longer takes a failed comparison as proof that pages count from 1

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill teaches the test read; `content/docs/automation/jobs.mdx` does and is updated here

When a test read (`POST /api/v1/automation/_source-trial`, **Test again** in Studio) names how the service pages, its last call compares page 1 with what the service sends when no page is named. If that call ran into a timeout, a rate limit, a network failure or an error of the service, the test still answered `proven` or `complete`, so a service that counts its pages from 0 could be saved and every sync left out its first page. It now answers `second_page_failed`, with the service's status where there is one: test again. The named paging still stands where the service refuses a request without the parameter, or answers it with something other than the list.

That last call may now take up to 15 seconds even when the first two used up the test's 30, so a test takes at most 45 seconds. A service that needs just under 15 seconds a call can still be tested to the end. For one that always fails without the parameter, add page 0 to the fixed parameters as well: the test then compares page 1 with page 0. Where page 0 fails too, add page 1 instead, after checking in the service's documentation that it counts its pages from 1.
