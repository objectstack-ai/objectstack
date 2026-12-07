---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): design mode saves referenced items before the menu, lists each item's save result, and refuses header buttons that cannot be saved when they are selected

Clause-②: no
Metadata-protocol: none

The design mode's staging area now decides what 「Save」 sends, in what order, and says what happened to each item:

- a staged change may name the other items it points at (`references`): those commit first. The app menu names every dashboard, report, page, object list and view its entries open, so a menu is never published pointing at an item that failed to save. When a commit fails, the items saved before it stay saved, and it and everything after it stay staged and are not sent (no server transaction spans them);
- after a save that stopped, the bar opens a list of every item the save held: saved, not saved with the reason, or not sent (and the item it waited on). The list stays until the next save, 「Cancel」 or 「Dismiss」;
- 「Header buttons」 asks, before it offers its panel, whether a change to the object's header buttons could be saved: a draft already pending in App Studio, a walled customization door, an unlisted package or a read-only customization package open the control on the reason instead, and nothing can be staged. The save's own checks stay;
- while something is staged, the bar says that a reload drops it: staged changes are not kept across a reload.
