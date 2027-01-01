---
'@objectstack/cli': patch
'@objectstack/plugin-audit': patch
---

Clause-②: no
Metadata-protocol: none

On a remote libSQL database (`libsql://…`), the dry run of a migration that touches sealed rows, and `os audit verify`, now run.

Before, these ended at their start with `Deferred schema DDL is not supported by the Turso REMOTE transport`, while `--apply` of the same migration ran:

- the dry run of an `os migrate` command that would write a record of an object with `lifecycle.seal`, such as `os migrate owning-companies` and `os migrate blank-single-values`;
- the dry run of `os migrate audit-key-material`, `audit-mail-bodies`, `audit-metadata-bodies` and `audit-side-copies`;
- `os audit verify`, which exited 2.

Each dry run now writes nothing and counts the rows that `--apply` then rewrites, amends or refuses. On such a database a run says that the schema sync was skipped, and the `--json` document of the four `audit-*` commands and of `os audit verify` carries `schemaSync: 'skipped'`. `--apply` still brings the tables it rewrites up to date first, and the message says that the counts leave that work out.

An `--apply` run that is refused because the database offers no session lock no longer touches the tables first. Before, it could already have rewritten a stored `updated_at` to another spelling of the same instant while it said that nothing was changed. This holds for a local SQLite database too. The two refusals of the audit seal lock now speak of the rewrite and its rows, because the command around them may have added a table or column first.
