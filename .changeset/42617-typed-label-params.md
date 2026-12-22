---
'@objectstack/service-messaging': patch
'@objectstack/plugin-security': patch
---

feat(messaging): typed permission-set, position and field label params in keyed notification text

Clause-②: yes (widening)
Metadata-protocol: none

A keyed notification's params (`EmitInput.keyedText.params`) take three more typed label params beside `{ object, fallback }`: `{ permissionSet, fallback }`, `{ position, fallback }` and `{ object, field, fallback }`. Each is resolved for each recipient, and for each inbox reader, the way the metadata routes serve the item: a permission set by `translatePermissionSet` and a position by `translatePosition` over the authored label the producer passes as `fallback`; a field by `translateObject` over the object's served field and its packaged base. The resolve options are the object label param's (the recipient's negotiated locale, the declared fallback chain, the declared `sourceLocale` else `defaultLocale`), so a reader in the deployment's source locale reads the authored label. A `{ key }` param read through `t()` gave that reader the default locale's row instead. Each shape is closed, and `emit()` refuses a malformed one before writing anything. A `{ key }` param keeps its `t()` reading, so rows stored earlier render as before. The new types are exported as `NotificationPermissionSetLabelParam`, `NotificationPositionLabelParam` and `NotificationFieldLabelParam`.

The access upgrade notice uses them. An adjusted permission set or position is now named by its typed label param, no longer by a `{ key }` param. The same goes for the set an app adds to an adjusted position and for the position or field a rename leads to. Each resolves over the label the app declares. The plan's sentence (`os package install --dry-run`) still uses API names. The cell and the values are not reworded yet.
