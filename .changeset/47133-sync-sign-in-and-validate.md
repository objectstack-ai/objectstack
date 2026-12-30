---
"@objectstack/cli": patch
---

feat(cli): `os login` is enough for `os push` and `os pull`, a project keeps its server, and `os validate` checks syncable packages

Clause-②: yes (widening)
Metadata-protocol: none

- `os push` and `os pull` use the session of `os login`, after `--token` and the key of `os environments use-runtime`. A session or a remembered key is sent to its own server only.
- A project keeps the address of the server it was first synced with, in the git-ignored `.objectstack/sync/server.json`, and a bare `os push` or `os pull` goes there. Naming another server with `--url` does not change it. It comes before the server of `use-runtime`, which is one for the whole machine.
- `os validate` checks every syncable package in `packages/` as a push checks its files, with no server and no key, and exits 1 on a finding. `--json` lists each with its package, file and line, and a passing run names the packages in `syncablePackages`. It also runs in a project that has such packages and no `objectstack.config.ts`.
- Both sync commands name what is wrong with the files before they ask for a key.

A project whose syncable package `os push` refuses now fails `os validate` too. Fix what it names. Nothing else to migrate.
