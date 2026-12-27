---
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-grid': patch
---

fix(ui): an action param that borrows a field keeps the field's limits, so a percent typed as 13 is stored as 13

Clause-②: yes (widening)
Metadata-protocol: none

A param that borrows a field (`{ field, objectOverride }`) took the field's type but not its `max`. A percent field with `max: 100` stores whole percents, and without `max` its input stores a fraction, so a typed 13 was sent as 0.13. The param now also takes the field's `min`, `max`, `scale`, `step`, `minLength`, `maxLength`, `rows`, `language`, `currencyConfig`, `unitConfig` and `valueDomain`, in the action dialog and in the selection bar's bulk dialog.

- The action dialog marks a value outside the field's `min` / `max` / `minLength` / `maxLength` on Confirm, with the message the record form shows, and does not run the action. This holds for existing actions too: a value outside the limits ran before.
- A param that names a `type` of its own, different from the field's, takes none of these settings, except that one number type drawn as another keeps `min`, `max`, `scale` and `step`.
- An amount whose currency is set on the record (`currencyMode: 'record'`) reads the code from the dialog when the dialog collects it. While the currency is not known, in a dialog or a form, the typed amount is no longer rounded to two decimals. The home amount line of the record form is not drawn in a dialog.
- On a record page, a param that borrows a field of an object the open app does not list is now filled in as usual. The page asks for that one object by name before the dialog opens; before, the param was a red box and the action could not run.

The types only gain members: `ActionParamDef` in `@object-ui/core` gains the optional members above, set by the resolver and not authorable on a param. `@object-ui/fields` gains two exports, `borrowedFieldSettings` and `missingParamOwners`.

Values already stored are not changed. An action that ran with a percent field of `max: 100` before this release may have saved a value a hundred times too small.
