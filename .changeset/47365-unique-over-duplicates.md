---
'@objectstack/metadata-protocol': patch
'@objectstack/driver-sql': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

Saving an object that newly sets `unique` over rows that already hold duplicates is refused before anything is stored.

Clause-②: no (narrowing)
Metadata-protocol: none

BREAKING for a save that used to be accepted: a field newly set to `unique`, or a new entry in `indexes` with `unique`, on an object whose stored rows already repeat that key now answers `409 DESTRUCTIVE_CHANGE` with a `unique_over_duplicates` finding. Before, the save was stored and reported live, the unique index could not be built, and duplicates kept being accepted; only the server log said so. The finding gives the number of duplicate groups and rows, never a value. `force` does not lift it, because the rule could not hold. To save, change or delete the repeated rows first, or save without the unique rule. A rule that is already declared is not asked about again, and neither is an object on an external datasource, a memory or MongoDB datasource, or a table without rows.

Studio tells this in its own words and offers no "Force save" for it.
