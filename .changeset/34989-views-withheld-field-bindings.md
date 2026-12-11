---
'@object-ui/core': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-calendar': patch
'@object-ui/plugin-gantt': patch
'@object-ui/plugin-timeline': patch
'@object-ui/plugin-map': patch
'@object-ui/plugin-grid': patch
---

fix(ui): views whose filter, sort or date binding names a field a disabled package withholds load their records

Clause-②: yes
Metadata-protocol: none

When a package that adds a field to an object is disabled, the served object leaves the field out and lists it under `_withheldFields`, and the data API refuses any read that names it (`400 INVALID_FIELD`). A view saved while the package was on can still name that field. Before, such a view failed: a calendar whose filter, sort or start date named the field showed an error instead of events, and a standalone kanban, gallery, gantt, timeline, map or grid whose authored filter or sort named it showed no records; a grid's export failed the same way.

Each of these views now reads its records without the comparisons and sort entries that name a withheld field, and keeps the rest of its filter and sort. A calendar whose start or end date field is withheld reads without a date window on that field, and a calendar that opens on its first or next record (`initialDate: first_record` / `next_record`) opens on today when its start date field is withheld. A list view whose kanban lane, calendar, gallery, timeline, gantt or map binding names a withheld field says so in its notice line, as it already did for the filter and sort. A gantt search leaves the withheld field out of its search fields; when every search field it names is withheld, it sends the term without search fields, so the server searches its default fields. A kanban asked to page its lanes whose lane field is withheld reads its records in one query instead of one query per lane. The view's saved definition is not changed: enabling the package again brings the field back into every read.

`@object-ui/core` exports the helpers the views share: `withoutWithheldFilterFields`, `withoutWithheldSort`, `omitFilterFieldsNamed` and `viewBindingFieldRefs`. No prop or metadata changed. Nothing to migrate.
