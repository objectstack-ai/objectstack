---
'@object-ui/app-shell': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

fix(ui): no record is changed from a list while an app is in Design mode

Clause-②: no
Metadata-protocol: none

An administrator who edited a list cell while the app was in Design mode really changed that record at once, although the bar's Save and Cancel suggest that changes wait. In Design mode a cell no longer opens and says that records cannot be changed there; a dragged card goes back, and deleting a row deletes nothing, with the same sentence. This covers an object's own list and an interface list page.

Outside Design mode a list edits, drags and deletes as before, and so does everything the mode is for: columns, filters and the view's settings still wait for its Save.
