---
'@objectstack/platform-objects': minor
'@object-ui/plugin-grid': patch
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/console': patch
---

fix(console): the audit log names import jobs and setting changes by their labels, not by their api names

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — the sibling title faces object-ref and sharing-rule-ref are taught nowhere in skills/**, only in content/docs/data-modeling/field-types.mdx, where this PR teaches setting-ref in the same way; the face names a settings key on a platform object's title field, so an app author has no use for it

In Setup → Audit Log, the Record column of an import job's rows now reads the label of the object that was imported into ("Task"), and a setting change reads the setting's label as its settings page shows it, in the reader's language ("Fiscal year start", "财年起始月"). Before, those rows read `showcase_task` and `fiscal_year_start` while the rows around them read real names. Nothing is stored or migrated: the labels are looked up when the row is drawn, so a renamed object or a translated setting reads right on old rows too.

How it works: a record whose title field declares a `widget` face is titled through that face wherever the console points at it, as the phone card and the record heading already did. `sys_import_job.object_name` declares the existing `object-ref` face. `sys_setting.key` and `sys_platform_setting.key` declare a new face, `widget: 'setting-ref'`, with `dependsOn: ['namespace']`: it names a settings key within the row's namespace from the settings manifest list (`GET /api/settings`) and translates it the way the settings pages do. A key no manifest the reader may read declares is drawn as the key, muted; if the list cannot be read, the stored key is drawn as before.
