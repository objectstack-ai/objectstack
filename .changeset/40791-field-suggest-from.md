---
'@objectstack/spec': minor
'@objectstack/metadata-core': patch
'@objectstack/driver-sql': patch
---

feat(spec): a field declares the field its value is suggested from on a create form (`suggestFrom`)

Clause-②: yes
Metadata-protocol: added

A field can now declare `suggestFrom: { field, transform }`: a record create form may suggest this field's value from another field of the same object, through a transform from a closed set. A Setup object's machine `name` declares `suggestFrom: { field: 'label', transform: 'slugify' }`, so typing the display name fills the API name, the way Studio's own create doors already do.

- **The transform set is closed** and opens with `slugify` only: Chinese characters romanised as pinyin first, accents dropped, lowercased, every run of other characters one `_`, no leading or trailing `_`, a leading digit prefixed `n_`, at most 64 characters (`Sales Order` → `sales_order`).
- **A suggestion, not a rule.** The form stops suggesting once the person edits the field, it never runs when a record is edited, and no server door reads it. An import, an API write or a flow that omits the field gets nothing, and the object's own validations still judge the value saved.
- **Refused at parse** (every door: `defineStack`, `os validate`, the metadata save): an unknown transform or key; the key on a field a person does not write (`readonly`, `uiReadonly`, or computed: `formula`, `summary`, `autonumber`, or a field with an `expression`) or on any field type but `text`; a source that is the field itself or no declared field of the same object.
- **Field-level security:** a served object schema drops a field's `suggestFrom` when the caller cannot read its source field (`@objectstack/metadata-core`). `@objectstack/driver-sql` classifies the key as presentation: no column changes.

No create form reads the key yet; the console half ships in a follow-up. Until then the declaration is checked and stored, and suggests nothing. Nothing to do for existing metadata.
