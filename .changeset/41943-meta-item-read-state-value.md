---
'@objectstack/rest': patch
---

fix(rest): the metadata item read refuses a `?state=` value it does not understand instead of serving the active item

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a request-side change on one read door: no metadata key, value or stored item changes, and the fix is a client sending `active` or `draft`, or leaving the parameter out, so there is nothing for an upgrader to migrate -->

`GET /api/v1/meta/TYPE/NAME?state=` read only one value, `draft`, and answered every other value as if no `state` had been sent. A caller who mistyped the draft read (`?state=drafts`), sent a lifecycle word the read does not take (`?state=published`) or sent an empty `?state=` was given the active item, or a `404` that read as "no such item", with nothing saying the value had been ignored.

Such a value is now refused with `400 VALIDATION_ERROR`, in the same nested `{ error: { code, message } }` body the read already answers for a query parameter it does not know, naming the accepted values: `active` and `draft`, the lifecycle vocabulary `GetMetaItemRequest.state` declares. They are matched in any case, as before (`?state=DRAFT` is still the draft read), and `?state=active` is still the live read. The refusal is one rule of the item read's shared query decision, so `RestServer` and the runtime dispatcher's item read (the `/meta` answer on a host that mounts only the `createHonoApp` catch-all) answer it alike.

A caller who may not read pending drafts and sends `?state=draft` is still answered the published item, as before.

**BREAKING** for a client that sends `GET /api/v1/meta/TYPE/NAME` (or the namespaced `/meta/TYPE/NS/NAME`) with a `state` value other than `active` or `draft` in any case, or an empty `?state=`: it answered `200` with the active item (or that item's `404`); it answers `400 VALIDATION_ERROR` and serves no item.
The fix for a client: send `?state=draft` for the pending draft, `?state=active` or no `state` for the live item.
