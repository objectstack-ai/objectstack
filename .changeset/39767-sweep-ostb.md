---
'@objectstack/lint': patch
---

fix(lint): `field/select-missing-options` counts only `options` and `picklist` as a choice field's options source

Clause-②: no
Metadata-protocol: none

`os lint`'s data-model rule `field/select-missing-options` treated three more keys as an options source on a `select`, `multiselect` or `radio` field: `optionsFrom` and `dataSource`, which the field schema does not declare, and `reference`, which supplies no options on a choice field (and which `field/reference-on-non-reference-type` already refuses there). A choice field carrying only one of them was reported as having options. It now gets the same "has no options" warning as a choice field with no source at all. Nothing that `os validate`, `os build` or publish accepts or refuses changes: the field schema already refuses each of these shapes.
