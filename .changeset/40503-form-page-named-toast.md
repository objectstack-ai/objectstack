---
'@object-ui/console': patch
---

fix(console): a form page create or edit names the record it wrote

Clause-②: no
Metadata-protocol: none

Who sees it: a signed-in user who creates or edits a record from a console form page (`/forms/OBJECT.FORM`), for example the showcase's "New Task (Tabbed)" and "New Task (Wizard)" list actions.

- The success toast after the submit now names the record, as the record dialogs and the record form page do: `Task "Quarterly review" created` after a create and `Task "Quarterly review" updated` after an edit. The name comes from the object's declared name field when it has one. A record with no display name reads `Task created successfully` or `Task updated successfully`. It used to read a bare "Submitted".
- The confirmation still replaces an earlier refusal toast of the same form in place.
- The anonymous public form page (`/f/SLUG`) keeps its "Submitted" toast.
