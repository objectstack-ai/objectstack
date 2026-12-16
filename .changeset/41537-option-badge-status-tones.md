---
'@object-ui/fields': patch
---

feat(fields): an option declared gray, blue, green, yellow or red draws with the status tone pair

Clause-②: no
Metadata-protocol: none

A select, multi-select, tags, radio or checkboxes option whose declared colour is `gray`, `blue`, `green`, `yellow` or `red` now draws like a badge with a status `tone`: the neutral, info, success, warning or danger pair from the theme, with no border. A list that shows a tone status column beside option columns now reads as one family instead of two drawings. The pairs are theme tokens, so light and dark need no separate classes.

`getBadgeColorClasses` answers the tone classes for those five families, including a hex that it snaps to one of them; the read cell, the grid group pill, the kanban card badge and the filter value list all ask `getBadgeHexAppearance` first, so a declared hex still draws as declared on every one of them.

Unchanged: `orange`, `indigo`, `purple` and `pink` options, options with an explicit hex colour, and options with no declared colour (the muted badge). Nothing to migrate.
