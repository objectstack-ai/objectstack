---
'@objectstack/skills': patch
---

docs(skills): a select comparison in any condition uses the stored option value

Clause-②: no
Metadata-protocol: none

`objectstack-data` and `objectstack-formula` taught only that a field rule
refuses a select label. Each entry now says that any condition, a line's
header read as `parent.F` too, compares a `select` with its option `value`,
and that a label is refused or silently unmatched depending on where the
condition sits. `objectstack-data/rules/validation.md` gains § Option Values:
the positions where `os validate` and publish refuse a label, with the rule
id each answers (`validation-condition-option-label`,
`field-rule-option-label`, `display-rule-option-label`), and the positions
that accept a label with no finding and never match it.

Text only: no rule, schema or runtime behaviour changes.
