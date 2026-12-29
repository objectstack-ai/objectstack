---
"@objectstack/cli": patch
---

feat(cli): `os push` sends a syncable package's files to a server

Clause-②: no
Metadata-protocol: none

`os push [ID]` sends a package that declares `syncable: true` from its files in `packages/ID/` to a running server and publishes it there (ADR-0171). The first push creates the package. With `os pull` this completes the loop: write the files, push, adjust in Studio, pull. Both commands work the same on a local and on a remote server.

- The changed items are published together: all of them are live, or none is.
- A push stops and changes nothing when the server holds a change that was not pulled, or a draft that somebody has not published of something the push changes or deletes.
- A change that would lose or hide data, and the deletion of an object, need `--allow-data-loss TYPE/NAME` and a yes on a terminal, which `--yes` does not give.

Nothing changes for a package that does not declare the key. Nothing to migrate.
