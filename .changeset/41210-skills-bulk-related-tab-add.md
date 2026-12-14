---
'@objectstack/skills': patch
---

fix(skills): objectstack-data and objectstack-ui say that a child object without `bulk` in `apiMethods` gets no Add on a related tab

Clause-②: no
Metadata-protocol: none

Since 19.0.0 the console offers a related tab's **Add** (link existing records) only when the object that link writes serves `bulk`, because the link is one `/api/v1/batch` write. The skills named `bulk` only for the atomic parent-and-lines save, so an agent that copied a five-method `apiMethods` whitelist shipped an object whose related tabs had no Add, with nothing telling it why.

- **`objectstack-data` `rules/relationships.md`, § Detail-page related lists.** Teaches the rule: a child declaring `enable.apiMethods` without `'bulk'` gets no Add on a parent's tab.
- **`objectstack-data` `references/examples-objects.md`.** The `apiMethods` row of § Object Capabilities names what leaving `bulk` out costs and points at the rule.
- **`objectstack-ui` `rules/list-views.md`, § Master-Detail Forms.** The `'bulk'` sentence names the lost Add beside the refused save.

One case is added to the `objectstack-ui` eval set. Platform behaviour does not change, and nothing an author can write changes.
