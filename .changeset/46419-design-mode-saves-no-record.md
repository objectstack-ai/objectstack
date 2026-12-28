---
'@object-ui/app-shell': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

fix(ui): editing a cell, dragging or deleting in a list changes no record while an app is in Design mode

Clause-②: no
Metadata-protocol: none

An administrator who edited a list cell while the app was in Design mode really changed that record at once, although the bar's Save and Cancel suggest that changes wait. In Design mode a cell no longer opens and says that records cannot be changed there; a dragged card, calendar entry or Gantt bar goes back, and deleting a row deletes nothing. This covers an object's own list and an interface list page. The object's own actions, New, Import and the bulk Change Owner and Move to Another Company still work there (objectstack#46438).

Outside Design mode a list edits, drags and deletes as before, and so does everything the mode is for: columns, filters and the view's settings still wait for its Save.
