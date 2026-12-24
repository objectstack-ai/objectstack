---
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
---

fix(plugin-security): after an app upgrade, the administrator's notification lists only the access adjustments the upgrade changed

Clause-②: yes (widening)
Metadata-protocol: none

The notification sent after an upgrade listed every access adjustment of the app as changed, also the ones the new version did not touch and the ones the administrator had already kept. The one line that needed a decision stood among lines that did not.

- **The notification lists what is still owed.** An adjustment the upgrade left as it was, or one still in force that was saved or kept on the installed version, is no longer in it. A restriction that no longer takes effect, and an adjustment that cannot be read, are always in it. When nothing is left to tell, none is sent. The server log still lists every adjustment.
- **A restart without an upgrade no longer sends "Your access adjustments differ from the app".** Adjusting an app's access and restarting the server is not an upgrade, and the same adjustments are in Setup at any time. That notification's texts are removed.
- **A supplemental permission set is named by its label**, not by a name such as `position_crm_sales_manager_extra`.
- An app upgraded before the install door kept a record of what changed, or loaded from code, has no such record, so its adjustments are listed as before.

An environment that already received the long notification may receive one shorter one after this release.

`@objectstack/core` exports `readAccessAdjustmentStanding`, `isOwedAccessAdjustment` and the types `AccessAdjustmentStanding` and `UnchangedAdjustmentCell`. `GET /security/access-adjustment-findings` and the notification read which cells an upgrade left as they were from the same function. The route's answer is unchanged.
