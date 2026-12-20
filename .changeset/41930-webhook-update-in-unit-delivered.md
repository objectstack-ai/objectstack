---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks): a record write made inside a unit of work is delivered to its webhooks once the unit commits, instead of being lost

Clause-②: no
Metadata-protocol: none

A webhook lost every record update made through the REST data door on an object whose blocking `afterUpdate` hook makes the write door open its own unit of work (the stock showcase's `showcase_task` and `showcase_project`), and any write made inside a caller's `transaction()`. The delivery could not be recorded ("Transaction query already complete"), so no `sys_http_delivery` row was stored, nothing was sent, and the only trace was one `ERROR` line saying the event was LOST.

The webhook auto-enqueuer now handles each data event once the unit of work the write ran in commits, outside that unit; a write outside any unit is handled at once, as before. The `sys_webhook` and activation-ledger refreshes wait for the commit the same way, so a webhook saved inside a transaction arms once it commits.

One behaviour changes on purpose: a write whose unit of work rolls back is no longer delivered. Before, such an event could reach a receiver for a record change that never happened.
