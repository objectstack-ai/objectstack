---
"@objectstack/cli": patch
"create-objectstack": patch
---

feat(cli): `os sync` keeps the syncable packages of a project and a running server in step

Clause-②: yes (widening)
Metadata-protocol: none

`os sync [ID]` brings what was changed on the server into the files, then sends what was changed in the files and publishes it, for every syncable package of the project, in the order of their `dependencies`. It sends nothing while a package lacks something that the server holds, and each stop says what to do. Before this change that took `os pull` and `os push` for each package, in the right order.

`os pull` and `os push` get what it needs too:

- With `os dev` running in the project they need no address and no sign-in. They find the server at the port it listens on, and sign in as the administrator it seeded, for the time of the run. Before this change a first push went to port 3000, whoever had that, and a new development database refused the sign-in of the last one.
- When no server is known and none runs in the project, they stop and say so instead of going to `http://localhost:3000`. With a key in `--token` or `OS_RUNTIME_TOKEN` they still go there.
- An object with no records, and with none in its recycle bin, loses a field, or goes, without `--allow-data-loss`.
- An app or a dashboard whose `requiredPermissions` the caller does not hold is refused by name, with what it asks for. Before this change the publish ended in "You do not have permission to perform this action" each time.
- One sync command runs in a project at a time, and a second one waits for it.
- `os pull` lists the files it changed, and no longer names the drafts that an own push left when it was cut off.

A new project tells its agent in `AGENTS.md` to run `os sync` before it changes a syncable package and again when it is done.
