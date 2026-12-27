---
"@object-ui/app-shell": patch
"@object-ui/core": patch
---

A button in a record page's header no longer acts on the record you just left.

Clause-②: no
Metadata-protocol: none

- When you step to another record and press a button before that record has loaded, the button now acts on the record you stepped to. Before, a button that calls the server changed the record you had left, and a button that opens a form opened that record's form.
- Pressed while a page first loads, a button that opens a form now opens this record's form instead of a blank one.
- A button that needs something from the record itself does nothing until the record has loaded, and says "This record is still loading. Try again in a moment." These are: a button that writes fixed values to the record, one that opens a page in a dialog, one whose dialog shows the record or is filled in from it, and one that is offered only on a condition of the record. The built-in Edit, Change Owner and Delete do the same while the page still shows the record you left.
- Once the record has loaded, every button works as before. A row's own actions are unchanged.
