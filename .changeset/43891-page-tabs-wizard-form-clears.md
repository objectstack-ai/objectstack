---
"@object-ui/plugin-form": minor
---

A create form that sits in a page and is laid out as tabs or as a wizard is cleared after it saves, and links to the new record, as the flat form does. Such a form (`object-form` with `mode: 'create'` and `formType: 'tabbed'` or `'wizard'`) used to keep every value after Create, beside a live button: a second click wrote the same record again, and the tabbed form said nothing at all. Now it is empty again with its default values, on its first tab or step, and a line in it reads `Created “…”.` with a View link to the record. A double click writes one record. A refused save, or Create pressed while a file still uploads, keeps every value. The same holds for a long flat form that a phone draws as steps.

This is the new default for a form that says nothing about what follows a save. A wizard that declares `submitBehavior`, `resetOnSuccess` or `navigateOnSuccess` does what it did before. A tabbed form reads neither `submitBehavior` nor `navigateOnSuccess`, before or after this change, so it is cleared when it declares one. To keep the saved values on the page, declare `resetOnSuccess: false`.

The line takes the place of the wizard's "Created" toast. An authored `successMessage` is still toasted, now in a tabbed form too. Dialogs, drawers, edit forms, public forms, any host that passes `onSuccess` or `submitHandler`, and forms with child rows are unchanged.

Clause-②: yes (widening)
Metadata-protocol: semantic
