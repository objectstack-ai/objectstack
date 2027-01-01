---
'@objectstack/spec': minor
'@objectstack/plugin-security': patch
---

feat(plugin-security): the access explanation of one record says why in every organization

Clause-②: yes (widening)
Metadata-protocol: added

- `POST` and `GET /api/v1/security/explain` with a `recordId` answer an optional, read-only `reason`: the one way the record opens to the person (they own it, the default visibility, a record scope, View All, a share, a sharing rule, a queue, an approval, or the record it follows), or that nothing opens it. It has the shape of `companies.reason`, which only an organization with two or more companies gets, and only about another person. `reason` is there with one company or none, and for a person who asks about themselves.
- It is absent for a batch (`recordIds`), for a record the asker cannot read, and where another layer decided. A default visibility that a row-level security rule narrows counts as that.
- `companies` and every verdict are unchanged.
