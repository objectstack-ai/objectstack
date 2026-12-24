---
'@object-ui/i18n': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-charts': patch
---

fix(ui): an empty dashboard widget no longer reads as if its data were missing

Clause-②: no
Metadata-protocol: none

A widget, a pivot or a chart with no rows said "No data yet" and "This widget loaded successfully and its query returned no records yet." On a list of exceptions, where empty is the good answer, that read as a fault. It now says "Nothing to show" and "There is nothing here at the moment.", in all eleven languages.
