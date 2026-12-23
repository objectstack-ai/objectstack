---
"@objectstack/skills": patch
---

docs(skills): the skills say that "Publish all" refuses an ungrouped record-mode total, list the standard unit decimals setting, and name the three newer import transforms

Clause-②: no

Metadata-protocol: none

Three published skill texts had fallen behind what the platform does. Nothing in the platform changes.

- `skills/objectstack-ui/rules/dashboards.md` and the eval `analytics-inline-vs-dataset.json` (case 15) said a package's "Publish all" and a package-bound draft's verdict do not refuse an object edit that newly leaves a stored dataset's record-mode total ungrouped. They refuse it (`measure-record-mode-ungrouped-refused`), as the object's own save and publish do; a "Publish all" that carries the dataset's new dimension with the object edit publishes both.
- `skills/objectstack-project/references/platform-catalog.md` gains a `sys_standard_unit_setting` row beside `sys_unit`: an organization's display decimal places for a standard unit code, kept in Setup, cleared by deleting the row. Its Planned row no longer lists unit display as unshipped: it now reads "Unit totals and conversion".
- `skills/objectstack-upgrade/references/examples-upgrade.md` listed the transforms the REST import runs as `none`/`constant`/`map`/`split`/`join`. It runs `trim`, `uppercase` and `lowercase` too.
