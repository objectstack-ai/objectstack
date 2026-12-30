---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --stored` no longer reports clean when it found no stored metadata to read because the project has no build output

**BREAKING** for a script that runs `os migrate meta --stored` in a project
without `dist/objectstack.json` and names no database.

FROM: with no build output, no database named, and no `sys_metadata` table in
the database it opened, the command answered `scanned: 0, clean: true` with exit 0. With `--apply` it also
created an empty local database file.

TO: the command stops with exit 1, creates nothing, and names the missing build
output and the database it opened. Under `--json` the answer is
`{ "error": "no_build_output", "message", "artifact", "database" }`.

The fix is one line: run `os build` first, or name the database in
`--database-url` or `OS_DATABASE_URL`.

Also, with no build output and no database named:

- Where `objectstack.config.ts` routes objects to a datasource it declares, the
  command now reads that database. Before, it read the local file.
- If that config does not load, the command stops with
  `host_config_unloadable`, because the declared database is not known.

A run that names its database (`--database-url`, `OS_DATABASE_URL`, `DATABASE_URL`
or `TURSO_DATABASE_URL`), a project with build output, and a database that has the
`sys_metadata` table and no row in it get the same answers as before.

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) the change is the exit code and answer of one command when it has nothing to read; no metadata an author writes changes, so there is no metadata to migrate -->
