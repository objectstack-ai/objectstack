---
"@object-ui/app-shell": patch
---

The first New or Edit form of a session no longer redraws the page behind it.

Clause-②: no
Metadata-protocol: none

Opening a record form over a list used to replace the list with its loading placeholder, the first time in each session, and then draw it again from the top. The list now stays as it is: the same rows, the scroll position and the selected rows are kept, and the rows are not read again. The form opens as soon as the definition of its own object is in hand, which a list already holds, and no longer waits for the definitions of all objects; what is typed in it stays when those arrive. Pressing New twice makes one step in the browser's history, so one Back closes the form. The same holds for a form opened over a record page, a dashboard or any other page of an app. A form of an object that the page does not hold still waits for its definition.
