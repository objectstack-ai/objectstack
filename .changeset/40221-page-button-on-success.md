---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui's pages rules name `onSuccess` on a page button's action

Clause-②: no
Metadata-protocol: none

`rules/pages.md`'s component catalogue now says that an `element:button` action of type `api`, `script` or `flow` may add `onSuccess: { navigate }`, whose template reads `${result.*}`, and points to `rules/actions.md` for the rules. Before, only registered actions were taught the hop, so an agent building a page did not learn that a page button can land on the record it created. Nothing an author can write changes.
