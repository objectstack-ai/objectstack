---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(automation): a test read says when only the start of the pages is unknown, and the sync wizard offers a way on

Clause-②: yes
Metadata-protocol: none
Skills-docs: none — no published skill teaches the test read; `content/docs/automation/jobs.mdx` does and is updated here

A test read (`POST /api/v1/automation/_source-trial`) makes a last call that checks whether page 1 is the service's first page. A service that allows two calls in a short time, and not three, or that fails whenever no page is named, ended that call in an error on every test. The answer was the same `second_page_failed` as for a page 2 that cannot be read, and the only way on that the wizard named was "the service does not page", which copies one page and says completed.

The answer now carries `paging.startUnchecked: true` where the pages were read and only this check brought no answer. `state` stays `second_page_failed`, so a caller that trusts only `proven` and `complete` is not affected.

In **New object → Sync external data** the wizard then offers two ways on: **Test with page 0**, which adds the first page to the fixed parameters and tests again, for a service that answers only when a page is named (it is offered too where such a service refused the first request, which names no page); and a box to tick when the service's API documentation says that its first page is page 1. The last step then says that this was not checked.
