---
'@object-ui/fields': patch
---

fix(fields): a lookup pick in a line grid no longer writes the picker's own text into the line

Clause-②: no
Metadata-protocol: none

Picking a record in a line grid copies the record's same-named fields into the line. The grid also copied the text the picker builds for its list: a line with a `description` column took the picked record's secondary text (a budget line became "senior" after picking a rate card of that seniority), even over a description already typed, and that text was saved with the line. A column named `label` or `value` took the record's title or id the same way.

A pick now copies one of those three names only when the referenced object has a field of that name. A product's own `description` still fills the line as documented, from the cell's list and from the browse-all table alike, and `autofill: false` still turns the copy off. A lookup column over authored `options` names no record, so a pick there writes only its value.
