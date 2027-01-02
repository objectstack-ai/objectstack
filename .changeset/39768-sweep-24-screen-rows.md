---
'@object-ui/console': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-timeline': patch
---

fix(ui): the first-run checklist, dragged list columns and the timeline each lose one small fault

Clause-②: no
Metadata-protocol: none

- First-run checklist, "Install or build your first app": an administrator who can open neither the marketplace nor App Studio is no longer shown the row. Before, it sent them to both and had no button. Where no marketplace is mounted, the button opens App Studio.
- List view: a column declared `hidden: true` that is shown after another column was dragged keeps its place when the view is saved. Before, the list drew it last and the saved view put it back at its declared place.
- Timeline: the end date and the count beside a group name are as dark as the text around them. Before, they were too faint to read in the light theme.
