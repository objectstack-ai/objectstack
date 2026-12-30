---
'@objectstack/spec': patch
---

docs(spec): the line grid's `sortField` description and the upgrade note say that typed line numbers stay

Clause-②: no
Metadata-protocol: none

The description of a `grid` field's `sortField`, and the upgrade note `line-position-field-is-a-number`, said that a number typed into a listed position column is replaced by 0, 1, 2. The grid keeps those numbers now, and both texts say so:

- **Remove** changes no other line's number.
- **Add** goes on from the highest number.
- **Move** hands the same numbers out in the new order. One is changed only where it is empty or the order needs a higher one. A number that must stay with its line through a move needs a field with another name.

Where the field is not a column people can type in, the grid numbers its lines 0, 1, 2 as before. No key, type or accepted value changes.
