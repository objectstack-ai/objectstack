---
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/app-shell': patch
---

fix(ui): a unit reads by its name, not its code, in every list, phone card and record page

Clause-②: yes (widening)
Metadata-protocol: none

- **An organization's own unit shows its name in a related list and on the record page.** A page that loads the record's organization together with the record drew the unit's code (`BOX_12`, or `15.00 JIN1` beside a quantity). It now draws the name (`Box of 12`, `15.00 Jin`). The unit always comes from the record's own organization: another organization's unit with the same code is never shown in its place.
- **The unit field beside a quantity shows its name.** A quantity with `unitMode: 'record'` reads its unit from another field of the record. That field had no unit setting of its own, so a list or a record page drew `KGM` next to `8.40 kilogram`. It now draws `kilogram`, as the form does. A field that declares its own `unitConfig` is unchanged.
- **Phone cards.** The cards a related list draws on a phone, and the line under the title of a record page on a phone, show the unit's name. A quantity on those cards now shows its unit too (`8.40 kilogram`, where the card drew `8.40`), as the table does.
- **What stays the same.** A retired unit and a code nobody knows still show the code. Sorting, filtering, inline editing, copying and exporting still use the stored code.
- **New in `@object-ui/core`.** `withObjectUnitCode(field, name, objectFields)` returns the field as a unit code field when a quantity of the same object points at it, for code that draws a field itself.
