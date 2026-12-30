---
"@objectstack/cli": patch
---

fix(cli): `os push` and `os pull` name the items that cannot be synced, and what a push with `--allow-data-loss` would drop

Clause-②: no
Metadata-protocol: none
Skills-docs: none — the platform skill's sentences on both refusals stay true

- **An item of a type that cannot be synced is named.** Both commands stopped with "also holds 1 pages", and the reader had to look for it in Studio. They now list each one, such as `form 'ticket.new'`.
- **The plan says what would be lost.** With `--allow-data-loss` it said only that the object changes, and then asked for a yes, or refused where there was no terminal to ask on. It now lists what changes in each item you named, such as `fields.stand_in: removed`. `--replace` lists the same for every item it changes.

Nothing to migrate.
