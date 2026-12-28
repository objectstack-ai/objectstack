---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/platform-objects': patch
'@object-ui/plugin-dashboard': minor
'@object-ui/i18n': minor
'@object-ui/types': minor
---

feat(spec,ui): a dashboard widget can say what its empty list means

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #44628

A dashboard widget takes `emptyState`, the shape a list view has: `{ title, message, icon, link }`. A list where empty is the good answer, such as goods to be counted again, can now say so in place of the platform's default text.

- It shows on a table, a pivot or a chart whose query returned no rows. A failed query still shows its error.
- Every part is optional. A title alone draws no second line; a message alone keeps the default title.
- The title, the message and the link's label are translated under `dashboards.<name>.widgets.<id>.emptyState`, or as an inline locale map. `os i18n extract` writes the keys and `os i18n check` counts them.
- It is refused where the widget draws one number and so is never empty: on `metric`, `kpi`, `gauge`, `solid-gauge` and `bullet`, and on a widget with no `dimensions`. Two or more `values` with no `dimensions` on a `table`, a `pivot` or a bar, line, area or combo chart take it. `checkDashboardWidgetEmptyState` is exported for a schema that is built from the widget's fields.
- Studio's dashboard form has the field on each widget.

Nothing to change on upgrade.
