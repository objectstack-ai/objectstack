---
'@object-ui/core': patch
'@object-ui/components': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-calendar': patch
'@object-ui/plugin-gantt': patch
'@object-ui/plugin-timeline': patch
'@object-ui/plugin-map': patch
'@object-ui/plugin-grid': patch
---

fix(ui): a standalone view says when it leaves out a filter or sort on a field a disabled package withholds

Clause-②: yes
Metadata-protocol: none

While a package that adds a field to an object is disabled, a view reads its records without the filter comparisons and sort entries that name that field, because the data API refuses the name. A list view already says so in a notice line above its records. A kanban, calendar, gallery, gantt, timeline, map or grid placed on its own (a page or dashboard element) left them out silently, so it showed more records than its filter selects, or in a different order, and nothing on screen said why.

Each of these views now draws the list view's notice line, in the same words, naming the fields its own read left out; a kanban also names a lane field it cannot page on. The line is not drawn when the package is enabled, and not drawn by a view whose records come from a list view, which draws its own. What the view reads is unchanged.

`@object-ui/core` exports `withheldNamesLeftOut` (the withheld names a read leaves out of a filter, sort and other references) and `NO_WITHHELD_NAMES_LEFT_OUT`; `@object-ui/components` exports `WithheldFieldsNotice`. No prop or metadata changed. Nothing to migrate.
