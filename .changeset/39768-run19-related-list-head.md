---
'@object-ui/plugin-detail': patch
---

A related list can be read and used on a phone, and its columns have headers.

- On a phone, the buttons in the head of a related list take the next row when one is not enough. They ran past the edge of the screen, New and Import among them. The title of a list no longer gives way to its buttons there.
- A column written as an object without a label, such as `{ field: 'amount' }`, shows the label of its field, as the column written `'amount'` does. Its header was empty. A header written as `''` stays empty.

Clause-②: no
Metadata-protocol: none
