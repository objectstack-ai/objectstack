---
"@object-ui/plugin-grid": patch
---

Clause-②: no
Metadata-protocol: none

A column that names a field the import does not offer stays unmapped.

The import's mapping step leaves out the fields the person may not write. A
column of such a field was then matched by itself to an offered field with a
similar name: in the user import, "Employee Number" went to "Phone Number".
With phone sign-in off every row failed; with it on, a number of 6 to 15 digits
was saved as the person's phone number. The step now reads the object's own
fields, and a column whose header is the name or the label of a field that is
not offered is skipped. The person can still map it by hand, and saved mappings
and templates work as before.
