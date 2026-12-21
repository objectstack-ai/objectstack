---
'@objectstack/skills': patch
---

docs(skills): the platform skill says two public origins for one deployment fail the boot

Clause-②: no
Metadata-protocol: none
Skills-docs: this change is the skills text itself — `skills/objectstack-platform/references/operations.md`

Since the deployment's public origin is resolved in one place (#40836), plugin-auth's configured, non-loopback `baseUrl` (which `os serve` fills from `OS_AUTH_URL`, else `BETTER_AUTH_URL`, `OS_BASE_URL`) and the approvals plugin's `publicBaseUrl` both register it, and when they name two addresses the boot fails with `PublicOriginRegistrationError`, naming both settings. The operations reference now lists an approvals `publicBaseUrl` beside `OS_AUTH_URL` in the port-sync list and has a pitfalls row naming the error as `os serve` prints it, the two settings and the fix: set both to one address, or drop `publicBaseUrl`. A new eval case asks for it. Nothing in the platform changes.
