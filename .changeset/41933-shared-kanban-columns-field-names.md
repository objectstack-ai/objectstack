---
'@object-ui/app-shell': patch
---

fix(console): a shared Kanban view created from the view dropdown's Add view card is saved, instead of being refused 422 at `kanban.columns`

Clause-②: no
Metadata-protocol: none

The Add view card starts a new view from the open one, whose columns can be column objects (`{ field: 'title' }`). The shared path mirrored that list into the Kanban block's `columns` unchanged, and the spec takes field names there, so the server refused the save and no view was created. The one builder both create doors use now names each column by its field before it writes the Kanban `columns` or the Gallery `visibleFields`; an entry that names no field is dropped, and when none is left the door's default columns are used. The view's own top-level `columns` keeps the spelling it had, and a view whose columns are already names is saved exactly as before.
