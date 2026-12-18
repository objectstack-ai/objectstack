---
'@objectstack/cloud-connection': patch
---

fix(cloud-connection)!: the marketplace install door admits `manage_metadata` holders only

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is which signed-in callers POST /api/v1/cloud-connection/install admits, a request answer with no rewritten form -->

**BREAKING** accept-set narrowing of `POST /api/v1/cloud-connection/install`. No switch restores the old behaviour.

Before, the door admitted any signed-in session of the environment that the authentication policy did not hold. Now it admits the callers the install-local doors admit for a package install:

- a session that holds the `manage_metadata` capability, read through the platform's authorization resolver as the install-local doors read it;
- under a walled tenancy posture, the platform operator only, judged by the same predicate the install-local doors and every other environment-metadata write door ask.

Every other caller, an organization administrator and a `manage_platform_settings` holder included, gets `403 PERMISSION_DENIED` naming the capability, before the runtime's cloud connection is consulted, before the request body is read, and with nothing sent to the control plane. A permission store that cannot be read is still `503`, never a `403`. The read doors beside it (`installation`, `install-namespace`, `installed`) answer as before.

Who needs to act: a person who installed apps from the marketplace without holding `manage_metadata`. Give them a permission set that carries `manage_metadata` (the shipped `admin_full_access` set does; `organization_admin` does not). Under a walled posture, installs are the platform operator's.
