---
'@objectstack/cli': patch
---

fix(cli): `os generate view` names the translation key of the view label it adds

Clause-②: no
Metadata-protocol: none

In a project that declares locales other than its source locale, `os generate object` names the translation keys the new object lacks and the file to add them to. `os generate view` printed only the generic locale line, so `os i18n check` went red on the new view's label with no key named.

`os generate view` now prints the same note, narrowed to the label of the list view it wrote: `objects.OBJECT._views.default.label` for `os generate view OBJECT`, and `objects.OBJECT._views.VIEW.label` for `os generate view VIEW --object OBJECT`. Keys the object and its other views already lacked are not repeated. Nothing is written to a translation bundle; the generic locale line still follows.
