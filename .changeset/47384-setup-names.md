---
"@objectstack/platform-objects": minor
"@objectstack/service-messaging": patch
"@objectstack/plugin-webhooks": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(setup): a Setup page is titled as its menu entry, and a session's revoke reason reads in words

Clause-②: yes (widening)
Metadata-protocol: none

- The pages behind Standard Unit Decimals, Delivery Log, Notification Events and Webhooks carry the menu entry's name in all 11 languages. In English the plural labels change: `sys_standard_unit_setting` is "Standard Unit Decimals" (was "Standard Unit Settings") and `sys_notification_delivery` is "Delivery Log" (was "Notification Deliveries"). Six Spanish menu entries and the Japanese Search Terms entry take their page's spelling.
- `sys_session.revoke_reason` is a read-only select with the 12 values the server writes, so the list and the record show "Ended by the user" instead of `user_revoked`. Stored values do not change, and the schema comparison reports no difference for a column an earlier version created. A new filter on this field offers "in" and "not in" instead of the five text matches (contains, contains ignoring case, does not contain, starts with, ends with). A filter saved with one of those keeps it and returns the same records.
- Chinese help calls the organization's default currency 默认货币 (預設貨幣) everywhere, as the setting does.
- Help texts name Setup, and in Chinese App Studio, by the name the menu shows in that language.
- The recycle bin shows its records as cards where the table does not fit, such as on a phone, so Restore is on the screen.
