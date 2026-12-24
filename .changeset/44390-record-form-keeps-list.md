---
"@object-ui/app-shell": patch
---

The first New or Edit form of a session no longer redraws the page behind it.

Clause-②: no
Metadata-protocol: none

Opening a record form over a list used to replace the list with its loading placeholder, the first time in each session, and then draw it again from the top. The list now stays as it is: the same rows, the scroll position and the selected rows are kept, and the rows are not read again. Only the form waits for the object definitions. The same holds for a form opened over a record page, a dashboard or any other page of an app.
