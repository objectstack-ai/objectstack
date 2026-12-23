---
'@objectstack/cli': patch
---

fix(cli): `os generate types` keeps an object's or a field's label inside its comment

Clause-②: no
Metadata-protocol: none

The generated types show each object's and field's label in a block comment. A label is free text, so a comment end inside it is now written escaped, and the file stays one interface per object whatever the labels hold. An ordinary label is written as before.
