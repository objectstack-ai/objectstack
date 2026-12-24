---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): New dataset groups by a date, and a row count reads the same in the picker and on the chart

Clause-②: no
Metadata-protocol: none

- The New dataset dialog lists the object's date and datetime fields under Group by. A picked one is written as a date dimension grouped by month, and the dialog's hint says so. Another granularity is set in the dataset designer, as before.
- A dataset measure that counts rows and has no label shows as "Count" (「计数」 in Chinese) in the measure pickers, the name the chart already gives it. A measure with a label of its own is unchanged, and nothing is written into the dataset.
