---
'@objectstack/lint': patch
---

fix(lint): the liveness lint walks a stack's `forms`

Clause-②: no
Metadata-protocol: none

The `form` metadata type has a liveness ledger (`form.json`, seven `dead` rows), but the stack walk behind `liveness-dead-property` and its sibling rules never read `stack.forms`, so a `defineForm` item that sets one of those keys drew no warning. The walk now reads `forms` the way it reads `reports` and `dashboards`: a form item's ledger keys are its top-level keys, because a form view's body sits at the item's top level. All seven rows are retired keys today, so a parsed stack never carries one and nothing changes for a stack that passes `defineForm`; a stack handed to the lint unparsed now gets the same `dead` finding every other listed type gives, naming the form (`form 'OBJECT.KEY'`). The repository's own example forms (one in the CRM example, seven in the showcase) draw no finding.
