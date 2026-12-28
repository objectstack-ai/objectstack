---
'@objectstack/plugin-hono-server': patch
'@objectstack/plugin-auth': patch
'@objectstack/hono': patch
'@objectstack/trigger-api': patch
'@objectstack/plugin-webhooks': patch
'@objectstack/plugin-approvals': patch
'@objectstack/console': patch
'@object-ui/console': patch
---

fix(deps): hono moves to ^4.13.26, and the Console is built with es-toolkit 1.53.1, the releases that fix two public advisories

Clause-②: no
Metadata-protocol: none

`hono` 4.13.26 fixes GHSA-fchq-xxfc-3c5m: its AWS Lambda adapters put the `Host` header into the request URL without a check. No ObjectStack package imports those adapters, so a deployment on the Node server was not exposed. A host that mounts `@objectstack/hono` behind an Application Load Balancer through `hono/aws-lambda` should run `hono` 4.13.26 or later. The declared ranges move so that a downstream install lands on the fixed release too. The `@objectstack/hono` peer range on `hono` stays `^4.12.8`.

`es-toolkit` 1.53.1 fixes GHSA-mc5p-3gj7-h877 in its `template` function. The Console reaches `es-toolkit` through its chart and diagram libraries, and neither of them calls `template`.
