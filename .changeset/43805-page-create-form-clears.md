---
"@object-ui/plugin-form": minor
"@object-ui/app-shell": patch
"@object-ui/types": minor
---

A create form that sits in a page is cleared after it saves, and links to the new record. Such a form (`object-form` with `mode: 'create'`) used to keep every value after Create, beside a live button: a second click wrote the same record again. Now the form is empty again with its default values, and a line in it reads `Created “…”.` with a View link to the record. The line stays until the next entry is started. A double click writes one record, and a refused save keeps every value. So does Create pressed while a file still uploads, which writes nothing; with `resetOnSuccess: true` or `submitBehavior: { kind: 'continue' }` that press used to empty the form.

Each page now has its own form: text typed on one page is no longer in the form of the next page opened from the menu.

This is the new default for a form that says nothing about what follows a save. A form that declares `submitBehavior`, `resetOnSuccess` or `navigateOnSuccess` does what it did before. To keep the saved values on the page, declare `resetOnSuccess: false`.

The line takes the place of the "Created" toast; an authored `successMessage` is still toasted. A reader who may not read the object's records gets the line without the link. Dialogs, drawers, edit forms, public forms, and any host that passes `onSuccess` or `submitHandler` are unchanged, and so are forms laid out as tabs, as a wizard, or with child rows.

Clause-②: no
Metadata-protocol: semantic
