---
'@objectstack/skills': patch
---

docs(skills): `objectstack-ui` says how a product's menu is laid out

Clause-②: no
Metadata-protocol: none

Text only. Nothing an author can write changes, and no check is added.

- `rules/navigation.md` says: one app for a product, and a module adds its entries to that app through `manifest.navigationContributions`, with an example that compiles. The app's label says what people do there, not the brand. One entry per object, with its views switched on the list. No entry for a child object reached from its parent's record page, and none for what Home has (approvals, notifications, tasks). Groups from about six entries, one per business area. A `color` on every object, one per business family.
- The example follows these rules: one `opportunity` entry, no Approvals group, the label `Sales`.
- To keep the file within its size limit, the example no longer shows the approvals inbox entry (`componentRef: 'approvals:inbox'` gated by `requiresService`), the commented `defaultAgent` line and the `filters` entry. The list of admitted `url` schemes stays in `SKILL.md` only.
