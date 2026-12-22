---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks)!: a delivery never triggers another delivery, and a webhook on the delivery or webhook object is refused at save

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, accepted metadata value or public export changes, and no stored row is rewritten; what narrows is the object a sys_webhook row may name, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the `sys_webhook` write doors. No switch restores the old behaviour.

- **At save.** A create, update, import or seed that puts a webhook on `sys_http_delivery` (where deliveries are written) or on `sys_webhook` (the webhooks themselves) is refused with `400 VALIDATION_ERROR` at `object_name`, with the reason and the remedy. It was accepted before; a webhook on `sys_webhook` never sent anything.
- **At delivery.** Record changes on those two objects are never delivered, whatever webhook is stored. A webhook already stored on one of them, or declared in code on one, sends nothing, and the server log names it once. A webhook with no object receives the changes of every object except these two.

Fix: FROM `object_name: 'sys_http_delivery'` (or `'sys_webhook'`) TO the business object whose changes you want sent, or an empty `object_name` for every other object. To follow failed deliveries, read `sys_http_delivery` through the data API filtered by `status`. A stored webhook on one of the two can still be switched off, moved to another object or deleted.
