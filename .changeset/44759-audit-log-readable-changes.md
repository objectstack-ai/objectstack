---
"@object-ui/console": patch
---

Clause-②: no
Metadata-protocol: none

fix(console): the audit log says what a row changed in words

Setup's audit log printed a change as two blocks of JSON, with API field names and record ids. A row's drawer now lists each changed field by its label, before and after: people and linked records by name, a select value by its label, amounts and dates as the record shows them. A created and a deleted record read the same way, and the stored JSON stays one click away.

The list no longer has an IP address column, which was blank for every data change. The address now sits under the actor on the rows that carry one, such as a sign-in, and in the drawer only for the kinds of event that record one.
