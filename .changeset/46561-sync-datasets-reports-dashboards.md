---
"@objectstack/cli": patch
---

feat(cli): `os pull` and `os push` carry datasets, reports and dashboards

Clause-②: no
Metadata-protocol: none

A syncable package (`syncable: true`) may now hold datasets, reports and dashboards beside its objects, list views, app and translations. They are files like the others, one definition each: `datasets/NAME.dataset.ts`, `reports/NAME.report.ts` and `dashboards/NAME.dashboard.ts`. A change made to one of them in Studio comes back as that change alone.

- A dataset reads an object of the package, and a report or a dashboard reads a dataset of the package. Another name is refused at its file and line before anything is sent.
- A dashboard filter names an object of the package, or one of the platform's such as `sys_user`. Another package's is refused the same way.
- A menu entry that opens a dashboard or a report the package does not hold is refused the same way, with `requiresObject` too.

Nothing changes for a package without the three folders whose menu opens no dashboard or report. Nothing to migrate.
