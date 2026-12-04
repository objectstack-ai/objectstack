---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): duplicating a package that ships seed data copies every seed

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who duplicates a package that carries `seed` items (the Starter among them), through `POST /api/v1/packages/:id/duplicate` or the Studio's duplicate dialog.

- **Before:** every seed of the source was refused at the copy with "Unrecognized key(s) on this seed: `name`", so the duplicate answered `success: false`, listed each seed under `failed`, and the copy opened without its sample data.
- **Now:** each seed is copied under its copy name, aimed at the copied object, carrying only the keys the seed declaration admits. A duplicate with nothing else wrong answers `success: true` with `failedCount: 0`.
- Nothing changes for seed authoring: the seed declaration is as strict as before, and a seed body still has no `name` key.
