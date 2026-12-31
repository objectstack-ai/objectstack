---
"@objectstack/cli": patch
---

`os migrate plan` and `os migrate apply` run on a remote libSQL database (`libsql://`) again.

Clause-②: no
Metadata-protocol: none

Both commands exited 1 there with "Handing out the Knex instance (`getKnex()`) is not supported by the Turso REMOTE transport". Their drift report reads the text collation of `sys_packages`, a question only MySQL has, and it asked every driver for the connection to read it with. It now asks only a MySQL driver. The collation finding on MySQL and MariaDB is unchanged.

19.0.0 does not make this read; only the 19.1.0 `next` snapshots have the fault.
