---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a draft discard naming no package is refused beside a package's own item, as the draft read is

Clause-②: no (narrowing)
Metadata-protocol: none
<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the draft discard door's answer to a discard naming no package where two packages hold the name, a request whose accepted form (naming the package) is unchanged -->

**BREAKING** accept-set narrowing of the metadata draft discard door (`DELETE …?state=draft` naming no package), only where two packages hold the name. No switch restores the old behaviour; name the package with `?package=`.

A draft discard naming no package, of a name another namespace's package ships while a package holds its own stored item of that name and a draft of it, is now refused `409 RESOURCE_CONFLICT` naming both packages, as the draft read naming no package already is. On a kernel bound to an environment it answered `200` and removed that package's unpublished draft. The discard naming the package (`?package=`) removes its draft as before.
