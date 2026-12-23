---
'@objectstack/types': patch
'@objectstack/spec': patch
'@objectstack/organizations': patch
'@objectstack/cli': patch
'@objectstack/verify': patch
'@objectstack/lint': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-security': patch
'@objectstack/driver-mongodb': patch
'@objectstack/skills': patch
---

feat(types)!: the `group` tenancy posture is no longer available

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** narrowing of what a deployment can request. `OS_TENANCY_POSTURE=group` refuses the boot. `resolveTenancyPosture()` throws on it, so the refusal is the same under `os serve`, in a composed or embedded kernel, and with `OS_ALLOW_DEGRADED_TENANCY=1`. `os serve` and `os doctor` name the variable and the value to set. `@objectstack/organizations` declares `supportedPostures: ['isolated']`. No switch restores the posture. (ADR-0105 D1, as amended.)

A deployment that sets `single`, `isolated`, `multi` or nothing is not affected.

FROM → TO: `OS_TENANCY_POSTURE=group` → `OS_TENANCY_POSTURE=isolated`

Fix: set `OS_TENANCY_POSTURE=isolated` and start the server. The data and the memberships stay as they are, and no migration runs. Then:

- Each person works in one organization at a time and reaches the records of another by switching to it.
- Declare `organization` on every time-triggered flow and packaged job; one that declares none does not run under `isolated`.
- Replace an API key that carries no organization with one minted in the organization it should reach.
- Remove `organization` from the approvers of an approval node; `isolated` refuses it.

Do not set `single` on a deployment that holds several organizations: it draws no line between them. To run several companies as one organization, model them as business units under `single`, on a deployment that holds one organization.

`@objectstack/types` adds `REQUESTABLE_TENANCY_POSTURES`, `GROUP_POSTURE_REFUSAL` and `isGroupPostureRequest`. The upgrade guide lists the change as `group-tenancy-posture-refused`.

<!-- adr-0087: registered group-tenancy-posture-refused -->
