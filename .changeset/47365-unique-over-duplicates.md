---
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
'@objectstack/client': patch
'@objectstack/cli': patch
'@objectstack/driver-sql': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

Saving an object that newly sets `unique` over rows that already hold duplicates is refused before anything is stored.

Clause-②: no (narrowing)
Metadata-protocol: none

BREAKING for a save that used to be accepted: a field newly set to `unique`, or a new entry in `indexes` with `unique`, on an object whose stored rows already repeat that key now answers `409 DESTRUCTIVE_CHANGE` with a `unique_over_duplicates` finding. Before, the save was stored and reported live, the unique index could not be built, and duplicates kept being accepted; only the server log said so. The finding gives the number of duplicate groups and rows, never a value. `force` does not lift it, because the rule could not hold. To save, change or delete the repeated rows first, or save without the unique rule. An invalid body is still answered as invalid first.

Not asked, so saved as before:

- a rule that is already declared; an object on an external, memory or MongoDB datasource; a table without rows;
- a write that carries a stored or packaged body over: installing a package or a customization package, copying a package or moving items into one, `os migrate meta --stored`, and changing an object's default visibility while an extension draft is pending. A rule that such a write leaves off is reported as before, by the `[schema-drift] … BLOCKED` log line once it is live and by `os migrate plan`;
- publishing a draft that was saved before the duplicates arrived;
- a new unique field with a constant `defaultValue`, which the database writes into every stored row, and a new unique field with `renamedFrom`, which takes over the old column's rows. In both cases the index is not built if the values repeat, and the same log line says so.

Studio tells this in its own words and offers no "Force save" for it. `os meta register` and `os push` no longer suggest `--force` or `--allow-data-loss` for it, and the `force` option of the SDK's `saveItem` documents it.

<!-- adr-0087: not-required (no-migration-prescription) No metadata spelling changes: the same `unique` declaration stays valid, and whether a save is refused depends on the rows of that one database, which no rewrite of the source can answer. -->
