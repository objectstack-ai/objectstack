---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: the conditions of an action's params are checked on a button written on a page

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #48236

<!-- adr-0087: registered page-button-param-condition-unreadable-refused -->

**BREAKING** `os validate`, `os build`, `os lint` and the save or publish of a page refuse a `visibleWhen` or `requiredWhen` of an action param that cannot be evaluated, where the action is written on a page: the `action` of an `element:button`, an `action:button` or `action:icon`, or a member of an `action:group` or `action:menu`. A declared action was checked for this already. On a button a misspelt name was published without a word, and the dialog then always asked for the param (`visibleWhen`) or never required it (`requiredWhen`).

- The finding is `expression-invalid`, as for a declared action, and names the page, the button's place on it, the action and the param.
- FROM `visibleWhen: "record.reasn == 'duplicate'"` TO `visibleWhen: "record.reason == 'duplicate'"`: the message names the nearest param.
- A `visible` of such a param that reads `record` gives a warning that names `visibleWhen`. It is not refused.

Who can meet this: an `element:button` of an earlier release cannot hold either key, they were refused there as unknown. An `action:button`, an `action:icon` or a member of a group or a menu took both without a word, and they did nothing. A page that holds an unreadable one there is refused at its next save. Stored pages keep loading.
