---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a first save at a package carries only that package's own credential, or the environment's

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no skill teaches which code layer a first save at a package address starts from; the skills teach storing a credential through its declared reference, which does not move

**BREAKING.** A save addressed to a package (`?package=X`, its draft save included) with no stored row at that address starts its credential carry-forward from the code layer at X: X's own item, an item bound to no package (the environment's), or none. So it carries X's own withheld credential, the environment's, or none, for every metadata type whose items carry a credential, the types addressed by `(package, name)` included (`connector`, `webhook`, `flow`), as `datasource` already does. A save naming no package, and a later save of a package's own stored item, are unchanged.

Migration: a first save at a package that ships no item of the name keeps the credential the save itself sends, or the environment's own item's where one is bound to no package, and nothing else. Send the package's own credential in that save, or store it outside the metadata and name it through the declared reference (a connector's `auth.credentialRef`). A first save of an inbound `api` flow with no secret of its own is refused `422 INVALID_METADATA` (`flow-api-trigger-secret-missing`); send the package's own secret.

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export changes shape. The moved behaviour is the code layer one save's carry-forward reads: no stored row, registry slot or package binding changes, so there is nothing for a migration to rewrite and no tombstone. -->
