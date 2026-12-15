---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a first save at a package carries only that package's own credential

Clause-②: no
Metadata-protocol: none

A save addressed to a package (`?package=X`, its draft save included) with no stored row at that address starts its credential carry-forward from the code layer at X: X's own item, or none. It carries X's own withheld credential when X ships the name, and none when X ships no item of it, for every metadata type whose items carry a credential, the types addressed by `(package, name)` included (`connector`, `webhook`, `flow`), as `datasource` already does. A body that then lacks a credential its type requires is judged as sent, so a first save of an inbound `api` flow at a package that ships none of the name supplies its own secret. A save naming no package, and a later save of a package's own stored item, are unchanged.
