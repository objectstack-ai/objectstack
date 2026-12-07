---
"@object-ui/app-shell": patch
"@object-ui/plugin-report": patch
"@object-ui/i18n": patch
---

feat(app-shell, plugin-report): a new report's data source offers New dataset on the app's objects, published at once and picked for the report

Clause-②: no
Metadata-protocol: none

Who sees it: a workspace admin building the first report of an app (Studio → the app → Reports → New, or the app's own reports index).

- **The app's datasets come first** in the report builder's data source: the ones the app's package holds and the ones that read one of its objects, then everything else.
- **While no dataset reads one of the app's objects**, the data source says, in one or two plain sentences, that a report reads a dataset and none reads this app's objects yet, and offers **New dataset** on each of the app's objects. The data source list no longer opens over that explanation.
- **New dataset opens on its object** and writes nothing until you name the dataset and press Create. The dataset is then saved and published in the same act, into the package the report is saved in (the same package pick as the report's Save, so you are asked at most once), and picked for the report. A refused publish leaves no dataset or draft behind and shows the server's reason in the dialog.
- An existing report's Edit and Studio's dashboard-widget New dataset are unchanged (the latter still saves a draft).
- Known residue: a dataset created this way stays published if you then leave the report unsaved.
