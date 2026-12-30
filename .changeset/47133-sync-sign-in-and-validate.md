---
"@objectstack/cli": patch
---

feat(cli)!: `os login` is enough for `os push` and `os pull`, a project keeps its server, and `os validate` checks syncable packages

Clause-②: no (narrowing) — `os validate` refuses a project whose syncable package (`packages/ID/` with `syncable: true`) `os push` and `os pull` refuse, and passed it before. What the two sync commands and a server accept does not move. The rest of this entry widens: two commands take one more key, and `os validate` runs in a project that has syncable packages and no config.
Metadata-protocol: none — no key, value or requirement of a metadata file moves. `os validate` did not read these files at all, and now holds them to the rules that they already had.

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no stored shape changes. The refusal of the sync commands is now also said by `os validate`, in the same words, so there is nothing for a migration to rewrite and no tombstone. -->

**BREAKING** accept-set narrowing at `os validate` (`@objectstack/cli`).

- **Before.** `os validate` did not read `packages/ID/`. A project with a syncable package that cannot be synced passed with exit 0, and `os push` refused the package.
- **Now.** It checks every syncable package as a push checks its files, with no server and no key, and exits 1 on a finding, before it loads the config. `--json` lists each finding with its package, file and line, and a passing run names the packages in `syncablePackages`. A project that has such packages and no `objectstack.config.ts` is checked too.
- **Unchanged.** A project without a folder in `packages/` that declares `syncable: true`, and `os build`.
- **The remedy.** Fix what it names, by file and line: `os push` asks for the same.

The sync commands:

- `os push` and `os pull` use the session of `os login`, after `--token` and the key of `os environments use-runtime`. A session or a remembered key is sent to its own server only.
- A project keeps the address of the server it was first synced with, in `.objectstack/sync/server.json`, and a bare `os push` or `os pull` goes there. Naming another server with `--url` does not change it. It comes before the server of `use-runtime`, which is one for the whole machine, and the command says when it passes that one over. A project that was synced with an earlier version takes the server of its next run without `--url`.
- Both name what is wrong with the files before they ask for a key.
