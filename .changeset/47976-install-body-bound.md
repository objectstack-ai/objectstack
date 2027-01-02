---
'@objectstack/cloud-connection': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/cli': patch
'@objectstack/spec': patch
---

`POST /api/v1/marketplace/install-local` now accepts a package of up to 32 MiB at default settings; before, it held the 10 MiB limit of every other route, so a large app could not be installed. A body over the bound is refused with `413 PAYLOAD_TOO_LARGE`, its size, the bound and what the operator can do. Where `OS_HTTP_MAX_BODY_BYTES` is set higher than 32 MiB, that limit holds. Every other route keeps its limit.

`os build`, `os package install FILE` and `os package publish` say how large the package is, with its largest parts, when a server may refuse it for its size (#47976).

Clause-②: yes (widening)
Metadata-protocol: none
