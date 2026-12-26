---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on MySQL, a lookup that keeps a uuid as text finds its parent in a table keyed by `BINARY(16)`

Clause-②: no
Metadata-protocol: none

An object whose access is `controlled_by_parent` showed an empty list on MySQL when its lookup held the parent's uuid as text and the parent table was keyed by a `BINARY(16)` uuid. It also did the other way round, with the lookup as bytes and the key as text. MySQL compared the text with the bytes and matched nothing. The driver now converts the text to the 16 bytes inside the statement. A person sees the children of the parents they may read, and no others.

- The uuid text may be in upper or lower case, with or without hyphens. A text that is no uuid names no parent and raises no error.
- Two columns of the same kind, and the other databases, are compared as before.
- MySQL cannot use an index on the text lookup for this comparison. It reads the child rows the rest of the filter leaves and looks each parent up by its key.
