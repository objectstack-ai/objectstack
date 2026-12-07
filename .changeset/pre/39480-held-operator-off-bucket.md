---
'@object-ui/components': patch
---

Clause-②: no
Metadata-protocol: none

fix(components): a filter row stored with an operator its field no longer offers opens showing that operator

`FilterBuilder` now mounts a row's own operator on every field type, not only on JSON-column fields. A sharing-rule condition saved on a radio field with a text operator (`$contains`, `$startsWith`, …) before radio joined the select operators used to open with a blank operator; it now opens showing that operator as one extra entry, and opening and saving the rule leaves it unchanged. A new row is still offered only the field's own operators.
