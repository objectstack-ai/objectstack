---
"@object-ui/app-shell": patch
---

fix(app-shell): a record shown where no edit form can open no longer offers Edit

Clause-②: no
Metadata-protocol: none

In Studio's preview of a list page, Edit in the record drawer did nothing when clicked, and so did Edit on a record opened in the inbox. Neither place holds a record form. The record view now draws Edit, and "Edit in form" on a field, only where a click has something to open. A field is still edited in place there, and a record page that shows a child table keeps its Edit, which edits in place. Every other page is unchanged.
