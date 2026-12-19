---
'@object-ui/app-shell': patch
---

fix(console): Design mode's Save holds an unfinished dashboard or report instead of sending it and losing every other edit

Clause-②: no
Metadata-protocol: none

In Design mode, a dashboard or report with a part left half filled is now held at Save, as App Studio held it. Examples: a global filter added and left empty, a filter whose Options From names its object but not its value and label fields, a card with no dataset or no measures, an Order item left empty, a chart with no axes. Before, Save sent it, the server refused it with a validation error, and every other edit in that item was lost with it, a changed label included.

Now nothing of the held item is written, and no customization package is created for it. The bar's result list names what it still needs, as a muted line and not an error ("Not ready to save: … Your changes are kept here; fill it in, then Save."). The item stays staged with all its edits. The other items in the same save are still saved, except one that points at the held item (the app menu opening it), which waits with it. Finish or remove the half-filled part, then press Save again.

Nothing an author can write changes: the check is the spec's own verdict on the item as edited, the one App Studio already applied.
