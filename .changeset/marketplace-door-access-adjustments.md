---
'@objectstack/plugin-security': patch
'@objectstack/cloud-connection': patch
---

feat(security): the marketplace install door lists the customer access adjustments an upgrade meets; a customization pair install names each adjustment it replaces

Clause-②: yes (widening)
Metadata-protocol: none

Widened published surface (additive, no metadata-protocol change, so both bumps stay `patch`): in `@objectstack/plugin-security`, `AccessUpgradeCheckResult` gains `adjustments` on its `clean` and `findings` outcomes (each finding of `classifyAccessAdjustments` with a `describe` sentence, or `null` when the rows could not be read). In `@objectstack/cloud-connection`, `POST /api/v1/marketplace/install-local` answers a managed re-install with `accessAdjustments`, and its `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED` refusal with `details.adjustments`; a paired customization package install answers `replacedAdjustments` and `replacedAdjustmentsNote`. Each key is omitted when it has nothing to say, so existing answers keep their key set.

- **The upgrade the administrator confirms at the door lists the adjustments.** On a re-install over an installed app, the access upgrade check now reads the app's paired `.custom` adjustment rows the way the upgrade plan does, against the incoming version with the installed one as the previous: every standing adjustment, the two fail-open classes (`orphan_tightening_lost`, `in_force_wider_than_app`) first, and the information line for a permission set the app adds to an adjusted position. They are listed, never confirmed: no adjustment refuses the upgrade, and none is part of the `confirmAccessUpgrade` token.
- **A pair install says what it replaces.** Installing a pair writes each item whole over the pair's row of the same name, never merged, and keeps every row the body does not carry. So an object extension in the body can replace a default-visibility (`sharingModel`) adjustment the environment holds. Each such replacement is logged before the first write and listed in the answer.
