---
'@objectstack/skills': patch
---

docs(skills): `objectstack-platform` teaches syncable packages and `os pull` / `os push`

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. Nothing an author can write changes, and no check is added.

- `references/operations.md` gains § Syncable packages: which package is one (a small new package of objects with their fields, list views, one app menu and translations, adjusted in Studio on a running server) and what stays in `src/`; the `syncable: true` mark in `packages/<id>/index.ts`, which `defineStack` refuses, so `objectstack.config.ts` never imports it; the file rules (one definition per file, its export line, literal values only); the order `os pull`, edit, `os push`, on a local and a remote server alike; the conflict marks a pull leaves; that `--replace` and `--allow-data-loss` need a person's yes on a terminal, which `--yes` does not give; that with no sync recorded on the machine and the two sides differing, a person picks the side with `--replace`; and that exit 1 means something is not in step, a stop before anything is written, or a push whose outcome is unknown. The guide is linked for the rest.
- `references/bootstrap.md`: `PATCH /api/v1/packages/:id` also reads `syncable`.
- `SKILL.md`: the Where to go row names the two commands.
- One eval case is added: a push that stops on a change not pulled is answered by `os pull`, never by `--replace`.
