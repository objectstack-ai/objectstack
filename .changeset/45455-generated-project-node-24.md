---
'create-objectstack': patch
---

feat(create-objectstack): a new project builds and tests on Node 24

Clause-②: no
Metadata-protocol: none

The `Dockerfile` of a generated project starts from `node:24-slim`, and its CI workflow runs on Node 24. The official image `ghcr.io/objectstack-ai/objectstack` moves to Node 24 with the same release. Node 24 is supported until April 2028; security support for Node 22 ends in April 2027.

An existing project does not have to change. `engines` still accepts Node 22 and later, and the platform's test suite still runs on Node 22 every night. To move, change `node:22-slim` to `node:24-slim` in the `Dockerfile` and `node-version` to `24` in the CI workflow.
