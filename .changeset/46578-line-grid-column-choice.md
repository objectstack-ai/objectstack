---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
'@object-ui/auth': patch
---

fix(ui): the lines of a document remember which columns a person switched on

Clause-②: yes (widening)
Metadata-protocol: none

A column that starts hidden (`defaultHidden`) and is switched on in the "Columns" menu of a document's lines is there the next time a document of that kind is opened: in the create form, in the edit form, in the edit state of a record page and in a `record:line_items` panel. Switching it off again is remembered too. Before, the choice was gone as soon as the form closed.

The choice is kept in this browser, for the parent object and the relationship of the lines, as a list keeps its column widths: it stays when the person signs out, and a different person signing in on the same browser clears it. A remembered column that is gone, or that no longer starts hidden, is skipped. A column whose `visibleWhen` is false stays away and comes back with its choice. A print page draws the columns of its author, whatever was switched on.

`GridField` of `@object-ui/fields` takes a new optional prop, `linesOf`: the parent object, the child object and the relationship field its choice is remembered for. Without it the choice lasts until the grid is closed, as before.
