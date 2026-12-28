---
'@objectstack/skills': patch
---

docs(skills): the data skill says how a record without an owner is opened to a portal user

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Three pages of objectstack-data carry the rule of #44503, so that an agent writes a portal catalogue that shows its records and an object that publishes:

- `rules/security.md`: a record without an owner is open to an `external` member only by a row rule in a set they hold; record shares do not apply there. The recipe for a whole catalogue is `using: '1 == 1'` on that object, for `select`.
- `rules/relationships.md`: `ownership: 'none'` never goes with `sharingModel: 'private'`.
- `references/examples-objects.md`: `'org'`, `'none'` and `'business_unit'` have no `owner_id`, and `private` is refused with them.

Nothing an author can write changes.
