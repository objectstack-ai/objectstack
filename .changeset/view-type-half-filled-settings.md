---
"@object-ui/app-shell": patch
---

Trying another view type no longer blocks the save. When the author started on a type's settings, left them unfinished and switched the view to another type, the unfinished settings stayed in the saved body and the server refused it, with no row left on the page to correct. On a view's Details tab and in the view designer, they are now kept in the editor and put back when the author returns to that type. Settings that are finished, and stored settings the author did not touch, are saved as before.

Clause-②: no
Metadata-protocol: none
