---
'@objectstack/skills': patch
---

docs(skills): a detail under a customer that companies share can be held to its own company

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. Nothing an author can write changes, and no check is added.

`objectstack-data` → `rules/security.md` now says how an app for a group of companies keeps
each company's quotes apart under a customer they share:
`sharing: { controlledByParent: { withinRecordCompany: true } }` on the
`controlled_by_parent` detail, with `owningCompany: { inheritFrom: [...] }` beside it. It
says who then reads a row, that the key changes nothing with fewer than two companies, that
`readScope: 'org'` on the detail lifts it, what happens to rows that name no company, and
where the key is refused. One eval case is added to `evals/group-companies.json`.
