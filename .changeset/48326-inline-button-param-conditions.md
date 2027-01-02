---
'@objectstack/lint': minor
---

fix(lint)!: the conditions of an action's params are checked on a button written inline on a page

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #48236

<!-- adr-0087: not-required (no-migration-prescription) the two keys judged, `visibleWhen` and `requiredWhen` of an action param, ship for the first time in this same release, so no released metadata holds one and there is nothing to migrate -->

**BREAKING** `os validate`, `os build`, `os lint` and the save or publish of a page refuse a `visibleWhen` or `requiredWhen` of an action param that cannot be evaluated, where the action is written inline on a page (the `action` of an `element:button`). A declared action was checked for this already. On a button a misspelt name was published without a word, and the param was then always asked for.

- The finding is `expression-invalid`, as for a declared action, and names the page, the button's place on it, the action and the param.
- FROM `visibleWhen: "record.reasn == 'duplicate'"` TO `visibleWhen: "record.reason == 'duplicate'"`: the message names the nearest param.
- A `visible` of such a param that reads `record` gives a warning that names `visibleWhen`. It is not refused.

Both conditions are new in this release, so no page of an earlier release is refused. Stored pages keep loading.
