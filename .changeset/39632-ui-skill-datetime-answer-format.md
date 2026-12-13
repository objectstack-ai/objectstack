---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui teaches the `datetime` answer-field format

Clause-②: no
Metadata-protocol: none

An action's `resultDialog` field (and a table cell or the dialog-level `format`) may declare `format: 'datetime'`: the value is an ISO 8601 instant with `Z` or an offset, drawn in the workspace time zone and the display language; any other value draws as `json`. The actions rule listed only the older six formats, so an agent showing an expiry timestamp reached for `text` and the dialog showed the raw ISO string. The rule now names `datetime` beside the others and among the cells drawn without a copy control.

Nothing an author can write changes. The bundle's eval cases are not shipped.
