---
'@object-ui/plugin-form': patch
'@object-ui/components': patch
'@object-ui/core': patch
'@object-ui/fields': patch
---

feat(ui): a new-record form shows the defaults it can work out, and keeps them current

Clause-②: yes (widening)
Metadata-protocol: none

A field whose `defaultValue` is a CEL expression, such as `today()` or a date counted from another field, used to stay empty on a new-record form until the record was saved. The form now shows the value as it opens and works it out again each time a field it reads changes, so what the person sees is what the save stores. The day is the organization's, not the browser's.

- It applies to every create surface: the page, drawer, modal, tabbed and wizard forms, the header and the lines of a master-detail form, and new rows of a record page's line table. Edit forms do not change.
- A value a person typed or cleared is never replaced, and a value filled by a lookup's `lookupAutofill` wins over the computed default.
- The computed default of a line's field that the person may not set is stored by the server: the form shows it where the person may read it and does not send it, so it is never the reason a save is refused.
- Showing a default does not make the form dirty, and a line that holds nothing but computed defaults is still blank: it is not written and no total counts it.
- A default the form cannot work out, `NOW()` and `now()` included, stays empty with "Set automatically when saved.", as before.

New exports: `evaluateExpressionDefault` and the types `ExpressionDefaultAnswer` and `ExpressionDefaultScope` from `@object-ui/core`, `ComputedDefaultsContext` and the types `ComputedDefaultsSource` and `ComputedDefaultsForm` from `@object-ui/components`, and `HOST_FILLED_CELLS`, `hostFilledCells`, `COMPUTED_CELLS` and `holdsNoInput` from `@object-ui/fields`.
