---
'@objectstack/spec': minor
'@objectstack/formula': minor
'@objectstack/runtime': minor
'@objectstack/lint': minor
'@objectstack/platform-objects': patch
'@object-ui/core': minor
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-grid': patch
---

feat(actions): an action's dialog asks for a param, and requires it, by what is entered in another

Clause-②: yes (widening)
Metadata-protocol: added

- An action param takes `visibleWhen` and `requiredWhen`, the keys a form field has. `record` is what is entered in the dialog, by param name, and `current_user` is the person running the action: `visibleWhen: "record.reason == 'duplicate'"` with `required: true` asks for the other ticket only when a ticket is closed as a duplicate, and then requires it.
- The dialog of one record, the dialog of several selected records and the server judge the two alike. While a param is not asked for, it is not required and its value is not sent; choosing back shows what was typed. A call that sends a value for such a param is refused with `400 VALIDATION_FAILED`, and the message names the condition.
- `visible` still says who is offered a param, and reads the page, not the dialog. A `visible` that reads `record` keeps its param always shown, as before, and the metadata check now warns about it and names `visibleWhen`.
- The metadata check refuses a condition that reads anything but the action's own params and the person, that fails while a param is empty, or that reads another in a circle.

An action that uses neither key behaves as before. Nothing to do.
