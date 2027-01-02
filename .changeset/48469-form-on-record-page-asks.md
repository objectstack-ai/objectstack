---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a form placed on a record page asks before what is typed in it is lost

Clause-②: no
Metadata-protocol: none

- An `object-form`, `view:form`, `object-master-detail-form` or `embeddable-form` on a record page now takes part in the page's unsaved changes, as `record:line_items` does. With something typed and not saved, going to another page by a link or a menu entry asks "You have unsaved changes. Are you sure you want to leave?", the page's own Edit asks first, and the actions on the record wait. Before, the page was left at once and the input was gone.
- Saving or cancelling the form, or typing the old value back, ends the question. A save the server refuses keeps it.
- Forms in a drawer or a dialog are unchanged: they ask when they are closed.
