---
"@object-ui/fields": patch
"@object-ui/components": patch
"@object-ui/plugin-form": patch
---

A lookup pick no longer changes a field that `readonlyWhen` locks

Clause-②: yes (widening)
Metadata-protocol: none

On an edit form, picking a related record filled every field its `lookupAutofill`
names, also one whose `readonlyWhen` rule was true. The form showed the picked
value, and the save left it out without a word. A pick now leaves such a field as it was.

- The rule is judged on the stored record and on the record with the pick applied,
  the picked reference and the other filled values included.
- The line grid does the same for each saved line, for the declared pairs and for
  the same-named copy.
- On the form, a field locked by `uiReadonlyWhen` is left alone too, because the form
  leaves it out of the save.
- A new record and a new line are not judged by `readonlyWhen`, so a pick fills them as before.

New and optional, for code that mounts these itself:

- `FieldWidgetComponentProps` takes `isPickTargetLocked`, the form's answer to whether a pick
  must leave a field alone. Without it a lookup widget fills as before.
- `GridField` takes `storedRows`, the lines as the server stores them. Without it a saved
  line is judged as it stands.
- `@object-ui/fields` also exports `writesPastLocks` and the type `PickTargetLock`.
