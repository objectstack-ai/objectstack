---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(ui): in a Chinese Studio, a refused formula says why in Chinese

Clause-②: yes (widening) — the Studio pack gains the zh-only `engine.celRefusal.*` keys, and an entry of `SchemaForm`'s `issues` takes an optional `refusal`
Metadata-protocol: none

A formula or a condition that names a field the object does not have was refused in English, whatever language Studio was in. In Chinese it now names the field, the object and the closest field name in Chinese. The same goes for a function that does not exist, a function written after a dot, a field written without `record.`, a field in braces, and a list field compared with one value.

This covers the formula box, the `visibleWhen`, `readonlyWhen` and `requiredWhen` boxes, validation rules, row access conditions, conditional formatting, and the conditions of a flow, as well as the list of problems on the page. A reason Studio has no Chinese words for is still shown as the server words it, and English reads as before.
