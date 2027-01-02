---
"@objectstack/platform-objects": patch
"@objectstack/service-messaging": patch
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Setup's **Delivery Log** and **Notification Events** show the title of each notification, on a wide screen and on a phone, so notifications that share a topic can be told apart. It is computed from what each row already holds, so older rows show it too, and a reader who may not see the row's payload does not see the title.

In Studio, a notify step you add to a flow starts with a topic (the field *Category*): the flow's name, then `NAME.2`, `NAME.3` for further steps of the same flow. A notification template or a notification preference can then choose that one notification. You can change the topic, or clear it to send under `notify` as before. Steps that exist are not changed, and the default of a step with no topic stays `notify`.

A preference that turns off `notify` does not cover a new step, because the step no longer sends under it.
