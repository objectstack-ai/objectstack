---
"@objectstack/cli": patch
"@objectstack/spec": patch
---

feat(cli): `os pull` and `os push` carry permission sets and positions

Clause-②: yes (widening)
Metadata-protocol: none

A syncable package (`syncable: true`) may now hold permission sets and positions, one definition each: `permissions/NAME.permission.ts` and `positions/NAME.position.ts`. Both commands stopped on such a file, and on a package that had one made in Studio.

- The files hold definitions only. Who holds a set or a position is data of the server, which no command reads, writes or deletes.
- The plan of `os push` says which right a set gives or takes, object by object, the capabilities, field rights and row-level policies it adds or removes, who may delegate what, and which sets a position gives or takes. No value is cut. It names a set that is proposed for every member (`isDefault`), and the positions whose holders the server moves (`renamedFrom`).
- A push of them is confirmed as any other push is, and `--yes` answers it.
- `os generate permission` writes into a syncable package, and `os generate object` says which set of the package can grant the new object.
- Studio no longer says that permission sets and positions do not sync: a server's package row lists both in `syncedTypes`.
- When `os pull` leaves an item on the server because it cannot be synced, it now says that `os push` stops until that is changed in Studio or the item is moved to another package.

Nothing to migrate. A package whose access rights are in a second package may leave them there.
