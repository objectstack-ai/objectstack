---
'@objectstack/driver-sql': patch
---

fix(driver-sql): when MySQL refuses an index because its key is too long, the message says so and gives the numbers

Clause-②: no
Metadata-protocol: none

MySQL allows 3072 bytes for one key, over all of its columns together. When an index passed that limit, the driver logged that a field declares no `maxLength`, also when every field of the index declared one.

The message now tells the two causes apart:

- **The key is too long.** It gives the bytes each column takes, their sum and the limit, and says to lower `maxLength` on the widest column or to key fewer columns.
- **A column has no length.** It says that the field declares no `maxLength`, as before.

Only the text of the message changed. The same indexes are built and refused as before.
