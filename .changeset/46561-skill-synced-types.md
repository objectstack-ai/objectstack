---
'@objectstack/skills': patch
---

docs(skills): `objectstack-platform` says that `os pull` / `os push` carry datasets, reports and dashboards

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. Nothing an author can write changes, and no check is added.

- `references/operations.md` § Syncable packages lists datasets, reports and dashboards among what a syncable package holds, and names their files: `datasets/NAME.dataset.ts`, `reports/NAME.report.ts`, `dashboards/NAME.dashboard.ts`.
- Each of the three is a typed constant (`export const X: UI.Dataset = { … }`, `UI.Report`, `UI.Dashboard`). `defineDataset` and `defineReport` are refused in these files, although `os generate dataset` writes `defineDataset` in `src/`.
- A dataset reads an object of the package, a report or a dashboard widget reads a dataset of the package, and the menu opens the package's own reports and dashboards. Another package's is refused.
- A new eval case asks for a dataset in a syncable package.
