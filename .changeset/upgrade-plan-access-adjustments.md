---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/cli': patch
---

feat(security): the upgrade plan and the access upgrade boot report list every customer access adjustment an app upgrade meets

Clause-②: yes (widening)
Metadata-protocol: none

Widened published surface (additive, no metadata-protocol change, so every bump stays `patch`): `@objectstack/core` now exports, from its security entry, the values `ACCESS_ADJUSTMENT_CLASSES`, `ACKNOWLEDGED_ACCESS_ADJUSTMENT_CLASSES`, `OBJECT_EXTENSION_TYPE`, `appAccessSideOf`, `classifyAccessAdjustments`, `compareAccessAdjustmentFindings` and `readAccessAdjustmentRows`, and the types `AccessAdjustmentClass`, `AccessAdjustmentFinding`, `AccessAdjustmentRegistry`, `AccessAdjustmentRow`, `AccessAdjustmentRowType`, `AccessAdjustmentSides` and `AppAccessSide`; in `@objectstack/objectql`, `planUpgrade(...).environment` gains `accessAdjustments`; in `@objectstack/plugin-security`, the access upgrade report (`AccessUpgradeReport`, reached through `accessUpgradeDelta` and `AccessUpgradeCheckResult`) gains `adjustments`, always present on the report the plugin produces, `AccessUpgradeCheckResult.stop` gains `'adjustments-unreadable'`, the `security.access_upgrade` notification payload gains `adjustments`, and `UpgradeReportTopicMessageId` gains 10 message ids. `adjustments` is optional where a report is an input to `accessUpgradeDelta`: a report built by hand without it is still taken, read as no adjustment finding, so existing callers keep compiling.

An app's paired `.custom` package can adjust its access in three rows: an object extension's `sharingModel`, a `position_extension` and a `permission_extension`. The customer's value always stays in force, so an upgrade can leave an adjustment that no longer means what the customer chose. Those rows are now read and classified by one rule, `classifyAccessAdjustments` in `@objectstack/core`, in two places:

- **Before the upgrade**, the package upgrade plan (`planUpgrade`, the install door's dry run) answers `environment.accessAdjustments`: each adjusted cell compared with the incoming version of the app, with the installed value beside it. `null` means the adjustments could not be read.
- **After the upgrade**, the access upgrade boot report lists the same findings against the app as installed, and the one administrator notification per finding set names each of them in the reader's language.

The classes, in the order they are listed:

- `orphan_tightening_lost` — the target is gone, and the evidence says it may live on under another name, so a tightening no longer takes effect (needs acknowledgement);
- `in_force_wider_than_app` — the customer's value grants more than the app's (needs acknowledgement);
- `unreadable` — the row cannot be applied, so its target grants nothing;
- `in_force_narrower_than_app`, `equal_to_app` (can be cleaned up in Setup) and `orphan_harmless`;
- `vendor_added_set` — information, plan only: the app added a permission set to a position the customer adjusted.

How "renamed" is told from "deleted": a field or position counts as renamed when a surviving field of the object, or a surviving position, names the old name in `renamedFrom`. A permission set records no earlier name, so when a set is gone under its name, a patch that withheld anything is reported as `orphan_tightening_lost`.

`os package install --dry-run` and `os deploy --dry-run` print the new section with the rest of the plan. Nothing rewrites, cleans or moves an adjustment row: every next step is the administrator's, in Setup.
