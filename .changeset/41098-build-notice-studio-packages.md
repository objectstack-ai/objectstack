---
'@objectstack/cli': patch
---

fix(cli): `os build` names a package built in Studio among what the artifact leaves behind, not only `.custom` customizations

Clause-②: no
Metadata-protocol: none

`os build` reads the local dev database after it writes the artifact and says which stored metadata the artifact does not carry. It used to count only the `<base>.custom` customization packages, so a package built from scratch in Studio (its "new package" or "new blank app" door), stored under an id of its own, was never mentioned, though a deployment of the artifact does not have it either.

The notice now counts every package that holds stored items in the dev database and that the artifact does not register: the same set `os package export` writes. Each is named with its item count, beside the database file and the `os package export` command. A package `src/` registers is never named, and a project whose database holds no other package prints nothing new.
