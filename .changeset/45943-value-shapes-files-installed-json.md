---
'@objectstack/cli': patch
---

fix(cli): `os migrate value-shapes --apply` and `os migrate files-to-references --apply` read an installed app's JSON columns as JSON

Clause-②: no
Metadata-protocol: none

Both commands booted plain under `--apply`. On a plain boot the objects of an app installed on the deployment (`os package install`, Setup) are registered after the boot's schema sync and are never bound to the driver, so their JSON columns read back as the stored text. `value-shapes --apply` then reported a valid installed value, such as a `location` stored as `{"lat":1,"lng":2}`, as a violation and recorded a failed run; `files-to-references --apply` took a multi-valued file field holding `["/api/v1/storage/files/ID"]` for an external URL and left it unconverted.

`--apply` now boots with its schema DDL held back and runs it before it reads or writes, as `os migrate apply` and the row-rewriting `os migrate` commands do. The missing tables and columns are still created before the scan. On PostgreSQL and MySQL the run now holds the schema-migration lock from boot to shutdown. Dry runs are unchanged, and so are the refusals over an installed app that cannot be read or a host config that cannot be loaded.
