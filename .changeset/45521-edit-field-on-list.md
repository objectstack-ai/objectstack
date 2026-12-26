---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
---

feat(ui): an administrator edits a column's field from its header menu

Clause-②: yes (widening)
Metadata-protocol: none

- The menu of a column's header moves the column: "Move left", "Move right". For an administrator who may author metadata it ends with "Edit field": name, description, options and default, kept in Design mode until "Save" and written for everyone. An installed app's field changes its texts alone, in its customization. A name typed over a translation is that language's.
- An option removed stays on the field under a `visibleWhen` that is never met, `false` or `false && (…)` around its own: records that hold it keep its value, name and color, it is offered to nobody and is no default. Added back, it has its own condition again. A line-item table names it on the line that holds it alone, and a board whose lanes are the field's options draws its lane while a card is in it.
- A record form and an inline editor no longer clear a value whose option was removed from the field. One the option's own condition hides is cleared as before.
- A column header shows the field's description on hover.
- `ListView` takes an optional `fieldEditing`; `GridFieldAuthoring` takes `columnMenuEntry` and `columnLabels`; `GridHeaderMenuProvider` takes `describeColumn`.
- `@object-ui/core` exports `isOptionWithdrawn`, `withdrawnOptionCondition`, `offeredOptionCondition` and `removedChoices`; `isValueStillOffered` takes the authored options as an optional third argument.
