---
"@objectstack/cli": patch
---

refactor(cli): the types `os pull` and `os push` carry are one table

Clause-②: no
Metadata-protocol: none

The two commands knew their four types, objects with their fields, list views, apps and translations, in several places of their code. They are now rows of one table, and one test holds every row to the round trip a type must pass to be synced. Both commands do what they did. Nothing to migrate.
