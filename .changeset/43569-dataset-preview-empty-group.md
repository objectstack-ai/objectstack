---
'@object-ui/app-shell': patch
---

fix(studio): the dataset preview's chart draws the empty group

Clause-②: no
Metadata-protocol: none

The chart in Studio's dataset preview now draws one bar per row of the table under it, including the group whose dimension has no value. That group is labelled the way a dashboard labels it: the name the dataset declares for it, or "(None)" in the reader's language.

Before, the empty group was not drawn, the other values moved under the wrong group, and the last group was missing, while the table was right. The chart's value axis also takes whole-number steps over a count now, as the dashboard's does. No metadata changed. Nothing to migrate.
