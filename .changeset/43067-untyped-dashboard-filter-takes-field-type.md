---
'@object-ui/core': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/console': patch
'@objectstack/console': patch
---

fix(console): a dashboard filter written without a type takes its type from the field it is bound to

Clause-②: yes (widening)
Metadata-protocol: none

A dashboard `globalFilters` entry may omit `type`. The dashboard then drew a text box whatever the bound field was and searched the field for the text typed, so on a date field every widget failed to load (`INVALID_FILTER` 400), and on a number or yes/no field every widget read zero or failed to load.

- **The control and the query now follow the bound field's declared type.** A numeric field (`number`, `currency`, `percent`, `rating`, `slider`, `progress`, `summary`) gets a number input compared for equality, a `date` or `datetime` field the date-range control, a `boolean` or `toggle` field a select of Yes and No (or the filter's own `options`, when they name exactly `true` and `false`). Every other field keeps the text box, as before.
- While the field's definition is being read, a placeholder stands for the control, and a widget the filter's default applies to waits rather than send the wrong query. A definition that cannot be read keeps the text filter, and the browser console names the filter when it holds a value.
- When widgets bind one filter to fields of different classes (`filterBindings`), the control stays a text box and each widget reads the text typed for its own field.
- A `defaultValue` is read for the field: `'5'` on a number, a preset name such as `'last_7_days'` or a day on a date, `true` on a yes/no field. A default the field cannot be compared with is not applied, and the browser console says so.

A filter that declares its `type` is unchanged, and nothing that published before is refused.
