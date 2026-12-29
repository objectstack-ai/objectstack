---
"@objectstack/cli": patch
"@objectstack/spec": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(cli): `os push` bundles the functions in a syncable package's `logic/` folder

Clause-②: yes (widening)
Metadata-protocol: none

A hook or an action of a syncable package may name a function in `handler`, imported from the package's own `logic/` folder, as an app does with `src/logic/`. `os push` type checks and bundles it and sends the script; `os pull` keeps the file's `handler` and brings back every other setting.

- A script made this way starts with a line that names its function and file. Studio shows it read-only, with that file beside it.
- When such a script was changed on the server, `os pull` names the item, saves the server's text under `.objectstack/sync/` and exits with 1. `os push` names it in the plan before it puts the function's script back.
- `os generate types` writes the types of the objects of the project's syncable packages too, so their names are checked in `logic/`.
- `os locate` finds the line in `logic/` for a script that this project pushed.
- `@objectstack/spec/data` exports `bundledScriptHeader` and `bundledScriptOrigin`, which write and read that first line.

Nothing to migrate.
