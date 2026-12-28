---
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/i18n': patch
---

fix(ui): actions, New, Import, bulk owner changes and record edits change no record while an app is in Design mode

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who pressed an object's action, created or imported records, changed the owner of selected rows or edited a field on a record page while the app was in Design mode really changed those records at once, although the bar's Save and Cancel suggest that changes wait. In Design mode an action now says that it does not run there, and one that only opens an address still opens it. New, Import, Change Owner and Move to Another Company open nothing and say that records cannot be changed there. On a record page and in the record drawer no field opens, and Edit, Duplicate, Change Owner, Move to Another Company and Delete are off with that reason; comments, reactions, file uploads and approval reminders are held too. The record form at its own address, an object's /data list and the forms on an app's own pages save nothing in Design mode either.

Outside Design mode everything works as before, and so does everything the mode is for: its Save still writes the changes to the app. Studio previews are unchanged.

For a host of its own: `@object-ui/react` now exports `DesignModeActions`, which holds the actions of the pages drawn in it while it is `active`, and `ActionRunner` in `@object-ui/core` has `holdForDesignMode(held)`, the switch it uses.
