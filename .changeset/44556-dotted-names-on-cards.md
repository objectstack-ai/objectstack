---
'@objectstack/lint': patch
---

fix(lint): `os validate` warns when a board, a gallery, a tree or another layout names a related record's field it cannot show

Clause-②: no
Metadata-protocol: none

Only a grid draws a field of a related record (`account.industry`). The same name on a kanban card, on a gallery card or in a tree was accepted without a word and then showed nothing. `list-view-field-dotted` now warns at each place that shows a field but cannot follow such a name: `kanban.columns`, `gallery.visibleFields`, `tree.fields`, the title of a kanban, gallery, calendar, timeline or map view, `tree.labelField`, `gallery.coverField` and `map.descriptionField`.

A view's own `columns` warn too, but only when nobody can open that view as a grid. Give the view a grid in `appearance.allowedVisualizations`, name the whole lookup, or copy the value onto the listed object.

It is a warning everywhere: nothing that saved or built before is refused now.
