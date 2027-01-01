---
"@objectstack/cli": patch
---

**BREAKING.** Without build output, a command that boots on the project's database reads the database the config declares, or stops with exit 1. It no longer reports "nothing to do" over a local file that nobody named.

This applies only where the build output (`OS_ARTIFACT_PATH`, else `dist/objectstack.json`) is missing and no database is named by `--database-url`, `OS_DATABASE_URL`, `DATABASE_URL`, `TURSO_DATABASE_URL` or a `.env*` file. There:

- **The config declares a default datasource.** `os migrate account-issuer`, `activity-changed-fields`, `comment-parent-pair`, `comment-participants`, `comment-reactions`, `list-preferences`, `recorded-by`, `resume` and the plan of `organization-ownership`, `os plugin trust add`, `list` and `revoke`, the key check of `os plugin install`, `os storage orphans`, `os db orphans`, `os secret orphans`, `os secret rewrap` and `os user set-password` read and write that database. Before, they used the default local file. `os db orphans`, `os secret orphans` and `os secret rewrap` also read the config's own objects. A command that writes also creates platform tables that database lacks, all of them tables `os serve` creates there. `os user set-password` creates more of them than it does with build output.
- **The config does not load.** FROM: these commands, `os migrate duplicates`, `multi-value-columns`, `audit-metadata-bodies`, `audit-mail-bodies`, `audit-key-material` and `audit-side-copies` answered over the local file, most with exit 0. TO: exit 1, `error: "host_config_unloadable"` under `--json`. `os storage orphans`, `os secret orphans` and `os secret rewrap` refused such a config before, and still do, with their own error.
- **There is no config either, and the local file has no `sys_metadata` table.** FROM: empty work, most with exit 0. TO: exit 1, `error: "no_build_output"` with `message`, `artifact` and `database` under `--json`, and no file is created, with `--apply` too. This holds for every command that boots on the project's database, except `os migrate plan`, `os migrate apply`, `os plugin trust add` and `os plugin install`. `os audit verify` answers with its own refusal code, exit 2.

A config that declares no datasource, a database you name, and a project with build output get the same answers as before. A local file that has the `sys_metadata` table is read as before.

Fix for a script that gets the refusal: run `os build` in the project root first, or name the database in `--database-url` or `OS_DATABASE_URL`.

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) the change is the exit code and the database of commands that had none to read; no metadata an author writes changes, so there is no metadata to migrate -->
