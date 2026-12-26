---
'@objectstack/service-automation': patch
---

fix(automation): a connector source test read no longer takes a stable `?hash=` or `?policy=` link parameter for a signature

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill teaches the test read; `content/docs/automation/jobs.mdx` does and is updated here

A link in a record is compared without the query parameters that sign it. `hash` and `policy` name a file or a policy more often than they sign one, and were removed on their own: records told apart only by `?hash=` or `?policy=` in a link, beside a status that repeats, read the same on both pages, and a source that pages answered `repeated`. They are now removed only beside a signature, as are `st` and `se`. Signing parameters of Alibaba OSS V4 (`x-oss-…`), Tencent COS (`q-signature`, `q-sign-time`), Qiniu (`e` beside `token`), Akamai (`hdnts`, `__token__`) and camel-case bearer tokens (`accessToken`, `authToken`) are also recognized.
