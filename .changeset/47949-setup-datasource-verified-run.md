---
"@objectstack/cli": patch
---

fix(cli)!: `os migrate value-shapes` and `files-to-references` connect a datasource made in Setup and check what it holds

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape is removed or renamed. What narrows is when two commands record a verified run and exit 0. -->

**BREAKING** for an operator whose run passed before over an app whose `defaultDatasource` names a datasource made in Setup. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

Both commands now connect a datasource made in Setup as the server does, and check the objects kept there.

- **An object that names such a datasource.** Before, both commands named it, recorded no verified run and exited 1, even when the database was up. Now its rows are checked, and the run is recorded once nothing is left.
- **An app whose `defaultDatasource` names one**: the project's, an installed app, or an app made in Studio. The server keeps the app's records there. Before, both commands looked in the default database instead, recorded a verified run and exited 0. Now the records are checked where they are. A value the contract refuses is found, and the run **exits 1** until it is repaired.
- **One that is down, switched off or cannot be opened, or whose SQLite file is not where the command runs**, is named with the reason. So is an app made in Studio that names it as its `defaultDatasource`, even if it has records in the default database. The flag is recorded as **not** verified, and the run exits 1.
- **A stored password** is opened with the key of the server (`OS_SECRET_KEY`, or the key file). The commands never make a key. Without the key, the datasource is named and the message says what is missing.
- **Two limits.** Where a plugin provides the key instead, `value-shapes` cannot open a stored password, and no verified run can be recorded while an object it checks is kept there. Where an installed app declares a datasource of the same name, these commands connect the app's, and the server connects the one made in Setup.
- **A datasource stored as external** is still not connected and stops nothing. What an app made in Studio has in the default database is checked there, as before.

A dry run changes nothing in that database. `files-to-references --apply` converts file values there, and `--apply` of either command creates a table or column there that the server would create at its next start.

What to do: run the command where the datasource can be reached, with the key of the server if it has a stored password. Repair what is named, and run it again. The other `os migrate` commands do not connect such a datasource, as before.
