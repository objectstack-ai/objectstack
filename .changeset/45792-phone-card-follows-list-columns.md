---
'@object-ui/plugin-grid': patch
'@objectstack/spec': patch
---

feat(plugin-grid): on a phone, a list's cards follow that list's own columns

Clause-②: no
Metadata-protocol: none

**The phone cards of every table list that declares its columns change.** A card now shows what its own list is about: the first money column is the amount, the status field is the chip when a column shows it, and the next three other columns are the line under the title, in the order the table shows them. Before, every list of an object drew the same card, from the object's `highlightFields`. A column that is hidden, masked or not readable is never on the card, and the reader's own column order and hidden columns count, as in the table.

**To change a card, order the list's `columns`.** Look at each list once on a phone after the upgrade: a list that leads with a weak column (a line number), or that puts a unit price before the total, shows that on its card.

Unchanged: a list that declares no columns still takes its card from `highlightFields`; an object with no `highlightFields` keeps the card it had; related lists, boards and everything on a computer stay as they were. No new key, nothing to migrate. The description of a list view's `columns` in `@objectstack/spec` now states the rule.
