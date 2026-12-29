---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks): a bulk change held back from an organization's webhook leaves a row, and a webhook saved during a read is not missed

Clause-②: no
Metadata-protocol: none

An organization's webhook that is subscribed to bulk changes now leaves a trace when one is held back. A bulk change that names no organization is still not sent to it, because its records may be another organization's. It is now recorded in `sys_http_delivery` as a `dead` row (shown as **Given up**) in the webhook's organization, with a reason that says what to do. The row holds the object, the kind of change and the time, never how many records or by whom, and there is at most one in a clock hour (UTC) for one organization and one object, on the webhook that met the change first.

A webhook saved while the webhooks were being read is no longer missed until the next periodic refresh, up to 60 seconds later: a save during a running read is followed by one more read.
