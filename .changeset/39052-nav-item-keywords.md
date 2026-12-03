---
'@objectstack/spec': minor
'@object-ui/types': patch
'@object-ui/app-shell': patch
---

feat(spec): a navigation item declares search aliases, `keywords`, and a translation bundle gives them per locale

Clause-②: yes (widening)
Metadata-protocol: added

Setup pages are being renamed (#39050), so a page must still be found by its old name. Two optional keys carry that:

- **`keywords: string[]` on every navigation item** except `separator` (it sits on the shared nav base, beside `label`). Source-language words a person may type to find the entry, such as its old name. Search only: never shown, never a route, never a gate. Each keyword is one trimmed, non-empty word or phrase of at most 60 characters, and an entry takes at least 1 and at most 20 (the dataset synonym's rule; an empty list is refused, so leave the key out instead); anything else is refused, not trimmed. `synonyms`, `searchTerms` and `searchKeywords` are refused with "did you mean `keywords`", and so is `aliases`, except on a `group`, where it is answered with both keys it can mean there (`keywords`, or `renamedFrom` for retired group ids). A `separator` refuses `keywords` with its own prescription.
- **`keywords: string[]` on a translation bundle's navigation node**, beside `label`: `apps.<app>.navigation.<id>.keywords` gives this locale's aliases for the entry, keyed by the same entry id as the label, at both translation doors (the file bundle and the registered `translation` item), under the same rule as the item's. The node still owes its `label`, and an unknown key is still refused.

The key is named `keywords`, not `aliases`, because `aliases` already means a retired-key rename map across the AI schemas.

Nothing reads either key yet. The reader is the command palette (#39055), which will match a query against the aliases resolved for the current locale. Until then the key is graded `planned` on the liveness ledger (`navigation.children.keywords`), its describe carries `[PLANNED — not yet read]`, and authoring it raises no warning: an alias nothing reads costs a search hit, not a gate.

The navigation contribution's `group` describe and example now name a current Setup group id, `group_integrations_dev`, instead of the retired `group_integrations`.

`@object-ui/types` declares `keywords` on its navigation item mirror, so `objectui validate` keeps the key, under the spec's rule, instead of stripping it; nothing in the console reads it yet. `@object-ui/app-shell`'s nav editors count `keywords` among the describing keys, so changing an entry's type keeps them.

No action needed for existing metadata: both keys are optional.
