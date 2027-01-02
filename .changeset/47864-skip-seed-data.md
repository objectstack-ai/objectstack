---
'@objectstack/runtime': patch
'@objectstack/cli': patch
'@objectstack/verify': patch
---

A server can start its apps without their seed data: set `OS_SKIP_SEED_DATA=1`.

Clause-②: yes (widening)
Metadata-protocol: none

Before, every start loaded the seed data of the apps the server starts itself, and the only way around it was a seed locale no dataset names, which printed a warning and counted an error at every start. With the setting none of it is loaded, and the start says so in one line: `Seeds:   not loaded, OS_SKIP_SEED_DATA is set (<app>)`. `GET /api/v1/ready` answers `seed: "settled"`, as after a seed that loaded.

- It covers the start, the rows a new organization gets, and objects added while `os dev` runs. A package somebody installs works as before.
- Rows already in the database are neither deleted nor updated, not even by an `upsert` dataset.
- Keep it set: the first start without it loads the seed data. It leaves out every dataset but those with `sample: false`, the key for rows an app needs to work.
- `os verify` reports such a seed as not run, with the name of the setting.
- The refusal of an `OS_SEED_LOCALE` no dataset names now also names this setting.

Without the setting nothing changes.
