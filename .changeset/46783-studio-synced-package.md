---
"@objectstack/spec": minor
"@objectstack/runtime": patch
"@objectstack/cli": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(studio): Studio says that a package is synced with files, and which types cannot be synced

Clause-②: yes (widening)
Metadata-protocol: added

In a syncable package (`syncable: true`, ADR-0171), Studio accepted a page, a flow or a permission set without a word, and from then on `os pull` and `os push` stopped for whoever works on the package's files.

- The pages of a type that cannot be synced now say so above the list, the create page and the item, and point to another package. Nothing is refused.
- The package's Overview says that `os pull` and `os push` keep it in step with its files. It used to say that only `os package export` takes the package out of the environment, which is wrong for a synced one.
- `GET /api/v1/packages`, `GET /api/v1/packages/:id` and `GET /api/v1/packages/summary` serve `syncedTypes` on a syncable package: the metadata types the two commands carry. `SYNCABLE_PACKAGE_METADATA_TYPES` in `@objectstack/spec/kernel` is the list. No other package's row carries the member, and no door enforces it.

A client that checks these answers against the strict `ListPackageSummariesResponseSchema` of an older `@objectstack/spec` needs this version once an environment holds a syncable package. Nothing else to migrate.
