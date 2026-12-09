---
'@objectstack/spec': patch
'@objectstack/objectql': patch
---

fix(spec): the number and boolean comparand refusals name the ISO week key among what a `{placeholder}` resolves to

Clause-②: no
Metadata-protocol: none

A `{placeholder}` comparand on a `number` or `boolean` field is still refused `INVALID_FILTER` / 400, with the same code and status; only the stated reason changes. A period key such as `{current_iso_week}` resolves to an ISO week key, which the old reason did not name.

- Number door, FROM: `a {placeholder} resolves to an id or a date, never to a number.` TO: `a {placeholder} resolves to an id, a date or an ISO week key, never to a number.`
- Boolean door, FROM: `a {placeholder} resolves to an id or a date, never to a boolean.` TO: `a {placeholder} resolves to an id, a date or an ISO week key, never to a boolean.`

Nothing to change in metadata or code: no behaviour moves.

`@objectstack/objectql`: comments only — the number door's docblock and the engine comment at the door's call site now say the same; nothing it publishes changes.
