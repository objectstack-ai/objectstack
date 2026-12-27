---
"@object-ui/plugin-grid": patch
---

Clause-②: no
Metadata-protocol: none

An import column that belongs to a field the import does not offer stays unmapped.

The import's mapping step leaves out the fields the person may not write. A
column of such a field was then matched by itself to an offered field with a
similar name: in the user import, "Employee Number" went to "Phone Number".
With phone sign-in off every row failed; with it on, employee numbers such as
`100-236` were saved as phone numbers. (A column of digits only was not
matched.) The step now reads the object's own fields, and a column that
resembles a field that is not offered more than any offered one is skipped,
also when its header is in another language than the interface. On a tie the
offered field keeps the column. The person can still map it by hand, and saved
mappings and templates work as before.
