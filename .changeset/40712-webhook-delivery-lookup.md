---
'@objectstack/service-messaging': patch
'@objectstack/plugin-webhooks': patch
---

feat(webhooks): a webhook's record lists its recent deliveries

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who opens a webhook in Setup now sees a Recent deliveries list on its record: each delivery's event, status, HTTP status, attempts and last update, newest first. Before, the only place to find them was the global HTTP Deliveries list, searched by the webhook's id.

- `@objectstack/plugin-webhooks`: the plugin adds an optional, read-only lookup column, `webhook_id`, to messaging's `sys_http_delivery` (an object extension in its manifest, indexed), pointing at `sys_webhook`. The lookup is what draws the list on the webhook's record page. It lives in this plugin, not on messaging's object, because `sys_webhook` exists only where this plugin is loaded, and messaging is mounted for every app. `sys_webhook` names the list first in its `relatedLists` (`{ list: 'sys_http_delivery.webhook_id', label: 'Recent deliveries' }`, then `'*'` for the record's other tabs), its title translated in all 11 locales; the column's own label is English. The auto-enqueuer passes the stored webhook row's id with each delivery, and so does the Send test door. A webhook declared in code has no row, so its deliveries carry no link and stay in HTTP Deliveries only.
- `@objectstack/service-messaging`: `EnqueueHttpInput` gains an optional `webhookId`, which the outbox writes to `webhook_id` on every insert, an ordinary delivery and a parked (never sendable) one alike, wherever the registered `sys_http_delivery` carries that column. A producer that leaves it out writes nothing there, so a flow `http` node's deliveries are unchanged, and an app without plugin-webhooks has no such column.

Deleting a webhook keeps its delivery history: the rows stay in HTTP Deliveries with the link cleared (`set_null`), until the table's 30-day retention removes them.

The schema sync adds the column on boot where plugin-webhooks is loaded. There is no backfill: rows written before the upgrade still name their webhook in `ref_id`, stay visible in HTTP Deliveries, and age out within 30 days, so each webhook's list fills from the upgrade onward. Nothing to migrate.
