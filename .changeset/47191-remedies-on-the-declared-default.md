---
'@objectstack/cli': patch
---

fix(cli): `os migrate multi-value-columns`, `os migrate duplicates` and the column step of `os migrate files-to-references` work on the database that holds the rows

These commands took their SQL to the database the boot opens first. Where the
project declares its default datasource in the config, the rows are in another
one, and the answers were wrong:

- `os migrate multi-value-columns` said that there was nothing to migrate, for a
  column that `os migrate plan` sends to it. It now reads every database the plan
  reads, and runs each remedy where the column is. Under `--json` each target
  names its `database`.
- `os migrate duplicates` reported no duplicate, with exit 0, where one value was
  held in two organizations. It now probes each object, its counters and the
  platform's runtime indexes in the database that holds them.
- `os migrate files-to-references` left the media columns of that database out of
  its column step. It now checks the columns of every database before it moves
  the first one, and records the move only when all of them moved. If the driver
  of one database cannot plan the move, no column is moved, and the run says so.

A project with one database gets the same answers as before.

Clause-②: no
Metadata-protocol: none
