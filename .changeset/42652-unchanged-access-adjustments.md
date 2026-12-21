---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/cloud-connection': patch
'@objectstack/runtime': patch
'@objectstack/cli': patch
'@objectstack/console': patch
---

fix(security): after an app upgrade, access adjustments the app did not touch are no longer reported as something the upgrade changed

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who added a permission set to an app's position, or a permission to an app's set, saw it reported as "wider" after every upgrade, even when the new version did not touch that position or set. The real changes were hidden among them.

- **Upgrade dry run** (`os package install --dry-run`, `os deploy --dry-run`): adjustments the upgrade leaves as they are stay listed, in a group of their own that asks for no acknowledgement and no longer says "the app's value becomes". Only new or changed ones are under "need your acknowledgement", as the real install already asked.
- **Setup → Upgrade Notices**, and the banners that read it, leave out an adjustment the app's upgrades did not touch. A change nobody has dealt with stays listed through later upgrades. An app upgraded before this release, or not through the runtime's install door, has no record of what changed, so everything is listed there as before.

New, all optional: `unchanged` on a finding of the upgrade plan, of the install door's `accessAdjustments` and of `GET /security/access-adjustment-findings`; `basedOn` and `installedVersion` beside it on the install door's. `@objectstack/core` exports `classifyAccessUpgradeAdjustments`, `accessAdjustmentsToAcknowledge` and the type `AccessUpgradeSides`.
