---
'@object-ui/app-shell': patch
---

fix(console): an unsaved mark on a field the app's set does not name follows the door's reading

Clause-②: no — UI only, presentation before save
Metadata-protocol: none

In Setup → permission sets, adjusting an app's set now marks a field restriction before it is saved the same way the saved set marks it. A field the app's set does not name is read through its object's grant: readable where the app's set grants read on the object, editable where it grants edit, from the set's own entry for the object, else its `*` entry. So on an object the app's set lets holders edit, making a field it does not name read-only shows the edit cell as added by your organization before save, and the save dialog lists that cell. On an object the set only lets holders read, a read-only field is no difference and is not marked, as before.

The change log reads a field cell a version row does not carry the same way, and 恢复 on such a field's cell puts its object's access back, taking the entry out once neither cell differs.

Before, the console read a field the app's set does not name as readable and not editable whatever its object granted, so a read-only restriction on an object holders can edit showed no mark until it was saved. No prop or metadata changed. Nothing to migrate.
