---
'@object-ui/app-shell': patch
---

fix(studio): the access set page keeps "changed by someone else" on screen while it reads the set again

Clause-②: no
Metadata-protocol: none

When a save on Studio → Access → a permission set is refused because another author wrote the set first, the page says so and reads the set again. The sentence now stays on screen, in one place, from the refusal until the author edits or saves again.

Before, the sentence first appeared in the save bar, then disappeared while the set was read again (the whole page was replaced by its loading skeleton), and came back as a new line below the page once the read landed. A slow read left the author looking at a skeleton with no word about why their change was dropped.

The page now drops the refused edit at once, as it already did once the read landed, and keeps the set on screen while it is read again: only the first read of a set shows the skeleton. While a read is in flight, the set cannot be edited or saved, so a save never carries the pin of a read that is being replaced. No prop or metadata changed. Nothing to migrate.
