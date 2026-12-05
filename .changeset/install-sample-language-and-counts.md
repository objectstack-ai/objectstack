---
"@objectstack/cloud-connection": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

The widening: a new read-only route, `GET /api/v1/marketplace/install-local/seed-locale`, served to `manage_metadata` holders, and a new `objects` member on the install answer's `seeded`; nothing that was served before changes.

The local marketplace install confirm now names the language an app's sample records will load in, when the app ships them per language. It asks the runtime first: `GET /api/v1/marketplace/install-local/seed-locale?appDefaultLocale=` answers `{ locale, source }` from the install's own choice (the organization's language setting, then the installing user's language, then the app's declared default). When that language is not the one the administrator reads the console in, the confirm says so and links to Language & Region, where the organization's language is set. The order of that choice is unchanged.

The install answer's `seeded` gains `objects`: the run split by object, whether the package defines each object, and why each skipped row was not written (`existing`, `withdrawn`, `noRowToUpdate`). The install note now counts only the package's own records as sample records, so it agrees with the clear and the sample-data count. Rows written to an object the package does not define (a platform object's timeline pointers) and updates that found no record are named instead of counted. "Already here, or deleted after an earlier load" is said only for rows where that is true. `inserted`, `updated` and `skipped` keep their meaning, and a runtime without `objects` is read as before.

A reinstall confirm opens with a reinstall's line, and no longer suggests an Everyone grant the administrator already accepted.
