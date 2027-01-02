---
"@objectstack/plugin-auth": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

After the records of removed directory ids are dropped, `directoryDoor().removedIds()` of the `auth` service answers `listOwed`, which names the last drop, and `confirmList()` takes that name with the confirmation. A platform administrator who confirms a list that was made before a later drop is refused with `list_unconfirmed`, so the sync reads the directory again and shows a new list. `listOwed` is `null` when no list has to be confirmed.

An error of the crypto provider is logged in the platform's own words, and the log says whether the key is missing or the provider did not answer.
