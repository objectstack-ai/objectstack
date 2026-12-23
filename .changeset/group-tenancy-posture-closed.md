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

Fix: set `OS_TENANCY_POSTURE=isolated` and start the server. The stored data and the memberships stay as they are, and no migration runs. Then:

- Each person works in one organization at a time and reaches the records of another by switching to it.
- Declare `organization` on every time-triggered flow and packaged job; one that declares none does not run under `isolated`.
- Replace an API key that carries no organization with one minted in the organization it should reach.
- Remove `organization` from the approvers of an approval node; `isolated` refuses it.
- Check records that point at a record of another organization. The stored value stays and other edits are saved, but a person in the record's organization cannot open the target, a new or changed link to it is refused (`reference_not_found`), and the integrity audit reports the record as a dangling reference. When every organization shares the target records and the object is your own app's, declare it `tenancy: { enabled: false }`. That opens every record of the object to every organization, not only the linked ones, so use it only where every organization may see the whole list. Then drop its old organization column with `os migrate apply --allow-destructive`, which also applies every other pending destructive change: read `os migrate plan` first, try both on a copy of the database, and take a backup. If the command names `os migrate organization-ownership`, run that first. A link to a record that must stay closed to the other organizations cannot be kept under `isolated`. Such a deployment needs its companies in one organization with business units; no command moves records from one organization to another, so plan that move before the upgrade.
- Review an app's installation-wide unique constraints. `os doctor` and `os migrate plan` list them, and the next install of such a package stops until they are confirmed.

Do not set `single` on a deployment that holds several organizations: it draws no line between them. To run several companies as one organization, model them as business units under `single`, on a deployment that holds one organization.

`@objectstack/types` adds `REQUESTABLE_TENANCY_POSTURES`, `GROUP_POSTURE_REFUSAL` and `isGroupPostureRequest`. The upgrade guide lists the change as `group-tenancy-posture-refused`.

<!-- adr-0087: registered group-tenancy-posture-refused -->
