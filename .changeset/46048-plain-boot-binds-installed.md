---
'@objectstack/cli': patch
---

fix(cli): the `os migrate` commands that boot plain read an installed app's JSON columns as JSON

Clause-②: no
Metadata-protocol: none

A schema boot that neither holds its DDL back nor skips its sync (the boot of `os migrate stored-references bind`, `os migrate packageless-overlays --apply` and `os migrate security-catalog-overlays --apply`) composed the apps installed on the deployment (`os package install`, Setup) but never bound their objects to the driver: they are registered after the boot's schema sync. Their JSON columns then read back as the stored text, such as `'[]'` for an empty list.

The boot now binds every composed object to its driver with the driver's DDL-free registration, as the boot that skips its sync already did. It runs no DDL: a table or column an installed app declares and the database lacks is still not created by these commands.
