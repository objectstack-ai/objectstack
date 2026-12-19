---
'@object-ui/app-shell': patch
---

fix(console): a menu entry's Badge, and every other text-or-number setting, is a plain text box on the item page

Clause-②: no
Metadata-protocol: none

On an app's item page, a navigation entry's Badge now shows its text as typed (`NEW`, not `"NEW"`), and plain text typed there is saved. Before, the box only accepted a quoted JSON literal: typing `HOT` left Save saying there was nothing to save, and nothing was written.

A setting that takes either text or a number, such as Badge, is served as one schema node with a list of types, and the item form had no box for that, so it fell back to its JSON editor. It now draws a text box: text that is a number in its usual spelling (`3`, `-2.5`) is saved as a number, and any other text (`NEW`, `007`) as the text itself. No metadata or prop changed. Nothing to migrate.
