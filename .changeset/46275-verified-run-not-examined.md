---
"@objectstack/cli": patch
"@objectstack/service-storage": patch
---

fix(cli,service-storage)!: `os migrate value-shapes` and `files-to-references` record no verified run over data in use that they did not see

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape is removed or renamed. What narrows is when two commands record a verified run and exit 0; no stored row has to be rewritten for it. -->

**BREAKING** for an operator whose run passed before. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

The flag these two commands record says that every table of the deployment was checked. They also recorded it where some data was never looked at. Now:

- **An object whose datasource cannot be connected and that has a field the command checks**, an installed app's or the project's own: the run does the rest, names the object and the datasource, records the flag as **not** verified and **exits 1**. Before, `files-to-references` passed over the object without a word, recorded a verified run and exited 0. `value-shapes` already failed, and now names the reason.
- **Without a project, beside an object made in Studio**: a table that nothing declares, an app this release cannot load, or an app's datasource that cannot be connected ends both commands the same way. Before, they recorded a verified run and exited 0, and named the data only where an app was installed. So a deployment made only in Studio, with rows in a table that nothing declares, goes from a 0 that said nothing to a 1.
- **The dry run exits 1 in the same cases**, and says that `--apply` would record no verified run. Before it exited 0, except `value-shapes` in the first case.
- **In a project, a table that holds rows and that nothing declares** (an uninstalled app may have left it) is named. The run is recorded and exits 0, as before.
- **An object without a field the command checks does not count**: no flag and no exit code changes. Without a project, beside an object made in Studio, it is not named any more. An object of an external datasource (`schemaMode` other than `managed`), which these commands never connect, changes no flag and no exit code either. Beside an object made in Studio it is still named if it has such a field.

Where the gate closes, a flag that an earlier run had verified is closed too, until a run passes again: strict value checks and the collection of released files stop until then, and after the next start a media column that had been moved takes new values in the older JSON form, which is read as before. No data is lost. Only `--apply` closes a flag, and only a run that passes opens it again.

Under `--json`, `incomplete`, `undeclaredTables` and `objectsOutOfReach` now appear in a project as well, and `gatePassed` is `false` where data in use was not seen.

What to do: make the datasource that is named reachable from where the command runs, or settle what else is named, and run it again. One case has no way out yet: **these commands do not connect a datasource made in Setup**, even when its database is up. While an object with a field the command checks names it, no verified run can be recorded, and the message says so. Two rarer cases stay closed as well: an object without an `external` block in an external datasource, until it is given the block; and, without a project beside an object made in Studio, a database whose tables cannot be listed. There, and where such a deployment holds rows in a table of something these commands do not load, the run fails each time. For the table the one way out is to move it out of the database. A run that was refused before is still refused, and no other `os migrate` command changes what it does or how it exits. Without a project, the other commands that rewrite rows now also name an object made in Studio whose datasource they cannot connect.

`@objectstack/service-storage`: `runFilesToReferencesMigration` takes one more option, `notExamined`, a sentence that names such data. While it is set the gate does not pass.
