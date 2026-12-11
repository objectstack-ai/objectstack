---
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-calendar': patch
'@object-ui/plugin-gantt': patch
'@object-ui/plugin-timeline': patch
'@object-ui/plugin-map': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
---

fix(ui): a kanban keeps its lane totals, and standalone views name every field they leave out, while a package whose field they use is disabled

Clause-②: no
Metadata-protocol: none

While a package that adds a field to an object is disabled, the data API refuses any read that names the field. A kanban placed on its own (a page or dashboard element) asked its lane totals and swimlane counts with its full filter, so when the filter named such a field those reads were refused and the lanes showed no totals. They now leave that comparison out, as the board's own record read already does, and a board whose lane field is withheld asks for no lane totals.

The notice line a standalone kanban, calendar, gallery, gantt, timeline or map draws now also names a withheld field the view itself is bound to (a calendar's or timeline's start date, a map coordinate, a gallery cover, a kanban's card fields and similar), and a gantt or grid names a withheld field in its `searchableFields`, as the list view's notice already does. The view's saved definition is not changed: enabling the package again brings everything back.

No prop or metadata changed. Nothing to migrate.
