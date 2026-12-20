---
'@objectstack/rest': patch
---

fix(rest): the metadata reset door refuses a `?state=` value it does not understand instead of resetting the active item, and every door that reads `?preview=` refuses a value other than `draft`

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a request-side change on the reset door and the preview switch: no metadata key, value or stored item changes, and the fix is a client sending a value the door reads, or leaving the parameter out, so there is nothing for an upgrader to migrate -->

`DELETE /api/v1/meta/TYPE/NAME` read one value of `?state=`, `draft` (discard the pending draft), and treated every other value as no `state` at all, which resets the published item. A caller who asked to discard a draft and mistyped the value (`?state=drafts`) reset the live item instead, and was answered `200`. Such a value is now refused with `400 VALIDATION_ERROR` before anything is reset, in the item read's words, naming the accepted values `active` and `draft` (the vocabulary `DeleteMetaItemRequest.state` declares). They are matched in any case, as before; `?state=active` and no `state` are still the full reset.

`?preview=` (the draft overlay) is read the same way on `GET /api/v1/meta/TYPE/NAME`, the list `GET /api/v1/meta/TYPE`, the qualified `GET /api/v1/meta/TYPE/NS/NAME` and `POST /api/v1/analytics/dataset/query` (and its `/batch`). Any value other than `draft` was a plain published read; it is now `400 VALIDATION_ERROR` naming the accepted value. `draft` is matched in any case on every one of these doors: the dataset doors compared it case-sensitively before, so `?preview=DRAFT` there is now the preview it is on the `/meta` reads. The runtime dispatcher's item read and list (the `/meta` answer on a host that mounts only the `createHonoApp` catch-all) answer the same refusal. On the qualified route, a mistyped `?state=` or `?preview=` is now refused before the address is admitted, where it could answer a `409` first.

A caller who may not read pending drafts and sends `?preview=draft` is still answered the published data, as before. The item read's existing `?state=` refusal now words its first sentence for both the read and the reset.

**BREAKING** for a client that sends the reset door a `state` value other than `active` or `draft` in any case, or an empty `?state=`: it answered `200` and reset the active item; it answers `400 VALIDATION_ERROR` and resets nothing. **BREAKING** as well for a client that sends `?preview=` with any value other than `draft` (in any case), blank included, on the doors above: it answered `200` with published data; it answers `400 VALIDATION_ERROR`.
The fix for a client: send `?state=draft` to discard the draft and `?state=active` or no `state` for the full reset; send `?preview=draft` for the draft overlay, or leave `preview` out.
