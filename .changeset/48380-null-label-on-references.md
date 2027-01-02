---
'@objectstack/spec': minor
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
'@object-ui/types': patch
---

feat(spec,ui): a lookup, user, master-detail or tree field can name its empty value (`nullLabel`)

Clause-②: yes (widening)
Metadata-protocol: added

- `nullLabel` is accepted on `lookup`, `master_detail`, `user` and `tree` fields, beside `number`, `currency`, `percent`, `formula` and `summary`. The record page keeps such a line in view and reads the word, for example "Nobody" for a ticket that waits in a queue. It was folded away with the empty fields. List cells, cards, related lists, read-only form fields and the owner line of an edit form read it too.
- To give the platform's own owner field a word, declare it on the object: `owner_id: Field.lookup('sys_user', { label: 'Owner', nullLabel: 'Nobody' })`. The word is translated by the field's translation entry, `objects.OBJECT.fields.owner_id.nullLabel`.
- Display only: the value stays `null` in the API, filters, sorting, reports and exports. A related record the reader may not read keeps its id and never reads the word. Without the key nothing changes.
