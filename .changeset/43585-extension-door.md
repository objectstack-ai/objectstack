---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): object extensions and picklist extensions no longer offer a New that cannot be saved

Clause-②: yes (widening)
Metadata-protocol: none

The New form of these two types asked only for a name, never for the object or picklist to extend, so every save was refused.

- Their lists offer no New. They say where an extension is made and link there: open the object and use "Add field" or change it, or open the shared picklist and use "Add option". Both work as before.
- An old link or bookmark to the create form opens the list.
- Extensions you already have still open, save and delete from the list.

When a save is refused for several problems, the message now names each problem whose field is not on the form, with its reason, below the count. Problems shown at their own field are not repeated.

Four texts are added to the Studio language packs: `engine.list.extensionDoor.object`, `.objectLink`, `.picklist` and `.picklistLink`.
