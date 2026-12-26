---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: an unknown or dotted name in an expand entry's `fields` is refused

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the nested projection's refusals; `content/docs/data-modeling/queries.mdx`, `content/docs/protocol/objectql/query-syntax.mdx` and the two API pages carry the rule and are updated here

**BREAKING** `POST /api/v1/data/:object/query` judges the `fields` of each `expand` entry on the related object, as it judges the top-level `fields` on the queried one. FROM `200` TO `400 INVALID_FIELD`, with nothing read:

- **a name the related object does not have**, such as `expand: { account: { object: 'account', fields: ['name', 'industri'] } }`. It was dropped, so the related record came back without it. Fix: correct the name; the message suggests a close one.
- **a dotted name**, such as `fields: ['owner.name']`. The related record was not read and its bare id came back. Fix: name `owner` and expand it one level further: `expand: { account: { object: 'account', fields: ['owner'], expand: { owner: { object: 'user', fields: ['name'] } } } }`.
- **an entry that is not a string**, such as `fields: [{ field: 'name' }]` or `fields: ['name', 5]`. It was dropped, or the related record was not read and its bare id came back. Fix: write the field's name, `fields: ['name']`.

The message names the place, `expand.account.fields`, at every level.

Not refused: a declared field the caller may not read, which is left out of the related record as on a direct read, and an entry whose target the API does not serve, which still answers the bare id. Reads through `engine.find()` keep their tolerance of an unknown name.

<!-- adr-0087: not-required (no-migration-prescription) a request-time refusal of a query body at the data door; no authored metadata key, value or stored row changes, so there is nothing for `os migrate meta` to rewrite. -->
