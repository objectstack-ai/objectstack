---
'@objectstack/service-messaging': patch
---

feat(messaging): HTTP deliveries show their event by name, beside the raw value

Clause-②: no
Metadata-protocol: none

Setup's HTTP delivery list now has an Event column that names the record change behind each webhook delivery in the admin's language: 记录创建, Record updated, Records deleted in bulk, and so on. The Label column beside it still shows the raw value (`data.record.created`), which is what the receiving system gets in the `X-Objectstack-Event` header and has to match on.

`sys_http_delivery` gains an optional select column, `event`. The outbox fills it when it writes the row: the label itself when the label is one of the platform's data-event types, and empty otherwise. A flow `http` node's `flow:NODE` label stays empty. No producer passes the value, and a label outside the list can never fail the insert. The Recent and Failures views show Event immediately left of Label, and the option labels ship in all 11 platform locales.

The schema sync adds the column on boot. Rows written before this change have no event and show only their label. The table keeps rows for 30 days, so they age out by themselves. Nothing to migrate.
