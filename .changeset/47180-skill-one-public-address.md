---
'@objectstack/skills': patch
---

docs(skills): the platform skill names `OS_BASE_URL` as a deployment's one public address

Clause-②: no
Metadata-protocol: none
Skills-docs: this change is the skills text itself — `skills/objectstack-platform/references/operations.md`

The operations reference tells an agent to set `OS_BASE_URL`. `OS_AUTH_URL` is described as its older name, which keeps working and wins when both are set. The approvals plugin's `publicBaseUrl` option is described as deprecated, and the pitfalls row for `PublicOriginRegistrationError` now says to drop it. Nothing in the platform changes.
