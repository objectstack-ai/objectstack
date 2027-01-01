---
'@objectstack/spec': minor
'@objectstack/plugin-security': patch
---

feat(plugin-security): the access explanation of one record says why in every organization

Clause-②: yes (widening)
Metadata-protocol: added

- `POST` and `GET /api/v1/security/explain` with a `recordId` answer an optional, read-only `reason`: the one way the record opens to the person (they own it, the default visibility, a record scope, View All, a share, a sharing rule, a queue, an approval, or the record it follows), or that nothing opens it. It has the shape of `companies.reason`, which only an organization with two or more companies gets, and only about another person. `reason` is there with one company or none, and for a person who asks about themselves.
- It is absent for a batch (`recordIds`), for a record the asker cannot read, and where another layer decided. A default visibility that a row-level security rule narrows counts as that.
- Every verdict is unchanged. `companies` is unchanged too, except under the retired `group` tenancy mode, where its `reason` now follows the companies the record check counted.
- `ExplainEngineDeps`, for code that builds the explain engine's dependencies itself: the optional member `explainCompanies` is replaced by the optional `explainStory`. FROM `explainCompanies: async (story) => companies` TO `explainStory: async (story) => ({ reason, companies })`. A bag that still gives the old name gets neither key in the report, and the compiler names it in an object literal.
