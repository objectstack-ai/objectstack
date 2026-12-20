---
'@objectstack/service-messaging': patch
'@objectstack/plugin-webhooks': patch
---

feat(webhooks): a webhook's record lists its recent deliveries

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who opens a webhook in Setup now sees a Recent deliveries list on its record: each delivery's event, status, HTTP status, attempts and last update, newest first. Before, the only place to find them was the global HTTP Deliveries list, searched by the webhook's id.

- `@objectstack/service-messaging`: `sys_http_delivery` gains an optional, read-only lookup column, `webhook_id`, to `sys_webhook`, indexed. The lookup is what draws the list on the webhook's record page. `EnqueueHttpInput` gains an optional `webhookId`, which the outbox writes to that column on every insert, an ordinary delivery and a parked (never sendable) one alike. A producer that leaves it out gets NULL, so a flow `http` node's deliveries are unchanged. The column's label and description ship in all 11 platform locales.
- `@objectstack/plugin-webhooks`: `sys_webhook` names the list first in its `relatedLists` (`{ list: 'sys_http_delivery.webhook_id', label: 'Recent deliveries' }`, then `'*'` for the record's other tabs), its title translated in all 11 locales. The auto-enqueuer passes the stored webhook row's id with each delivery, and so does the Send test door. A webhook declared in code has no row, so its deliveries carry no link and stay in HTTP Deliveries only.

Deleting a webhook keeps its delivery history: the rows stay in HTTP Deliveries with the link cleared (`set_null`), until the table's 30-day retention removes them.

The schema sync adds the column on boot. There is no backfill: rows written before the upgrade still name their webhook in `ref_id`, stay visible in HTTP Deliveries, and age out within 30 days, so each webhook's list fills from the upgrade onward. Nothing to migrate.
