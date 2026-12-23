---
'@objectstack/plugin-webhooks': minor
---

fix(plugin-webhooks)!: a delivery never triggers another delivery, and a webhook on the delivery or webhook object is refused at save

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: none — no skill teaches which object an outbound webhook may name; the webhooks docs page does, and it is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, every webhook declaration still parses and no stored row is converted; what moves is that a declared or stored webhook on one of two platform objects is no longer sent their record changes, and that a sys_webhook write naming one is refused; which object to name instead is the author's choice, made by hand -->

**BREAKING** accept-set narrowing of the `sys_webhook` write doors. No switch restores the old behaviour.

- **At save.** A create, update, import or seed that puts a webhook on `sys_http_delivery` (where deliveries are written) or on `sys_webhook` (the webhooks themselves) is refused with `400 VALIDATION_ERROR` at `object_name`, with the reason and the remedy. It was accepted before; a webhook on `sys_webhook` never sent anything.
- **At delivery.** Record changes on those two objects are never delivered, whatever webhook is stored or declared. A webhook already stored on one of them, or declared in code on one (`object` in `defineWebhook()` or the stack's `webhooks`), is sent no record change, and the server log names it once with the fix. A declaration still parses. A webhook with no object receives the changes of every object except these two.
- **Who moves, and the fix.** A stored webhook on one of the two: choose the business object whose changes you want sent, or leave `object_name` empty for every other object; it can also still be switched off or deleted. An update that sends the whole record back with that `object_name` is refused, so send only the fields that change. A declared webhook on one of the two: change `object` in its declaration, or remove it. To follow failed deliveries, read `sys_http_delivery` through the data API filtered by `status`.
