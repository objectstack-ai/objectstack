---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the `_env` address naming no member answers as naming the canonical member

Clause-②: no
Metadata-protocol: none

`GET /meta/TYPE/_env/NAME` for a bundled type (such as `email_template`) naming no member is the same request as naming the canonical member (`?member=en-US`). The admission asked the environment's item with no member, and the registry answers that with the environment's first member when it holds no canonical one. So, after a restart, where the environment held a package-less row of the name only in another member (say `fr-FR`) and an installed package that ships nothing of that name held the canonical member through a stored row, the read naming no member answered **200** and served that package's row at the environment's address, while `?member=en-US` answered **409 RESOURCE_CONFLICT** (`not-held-by-qualifier`, naming the package).

The admission now asks the environment's item at the canonical member when none is named, so that read answers **409** naming the package, as `?member=en-US` does. This moves the read naming no member from 200 to 409.

The package's row is still readable at its own address: `?package=PACKAGE` (or the package's namespace path `/meta/TYPE/NAMESPACE/NAME`). The environment's own row is still served at `_env` naming its member (`?member=fr-FR`).

Unchanged: a read naming a member; an environment that holds the canonical member; a type with no members.
