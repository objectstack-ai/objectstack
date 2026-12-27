---
'@objectstack/cloud-connection': patch
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-security': patch
---

fix(cloud-connection): a refused install of an app's customization package changes nothing

Clause-②: yes (widening)
Metadata-protocol: none

Installing an app's customization package from a file (`<app>.custom`, by `os package install` or `POST /api/v1/marketplace/install-local`) saved its items one by one and stopped at the first one it refused. The items before it had already replaced your own adjustments and stayed live, although the answer said the package was not installed, and the next problem in the file only showed on the next try.

**What happens now**

- **Every item is checked before the first one is written.** If any of them cannot be saved, nothing is changed.
- **One answer names every item that has to be corrected**, in the message and in `error.details.refused`: its type, name, place in the file, code, message and findings. `error.details.failed` is still the first of them, and the status and code are still that item's own.
- **Items of one file may need each other**, as before: an item is checked with the file's earlier items counted as there. A file that installed before still installs.
- **If a write still fails after the check**, for example because two items of the file conflict with each other or the database fails, everything this install had written is put back. `error.details.undone` lists what was restored, what was removed and what was not put back.
- **People who held a position under an earlier name keep it.** When the file renames a position and the install fails later, the undo also moves the holders back, also when the new position has to stay because it is in use. A new position that stays no longer lists the earlier name, so that no later restart or install moves anybody from there to it again. The undo leaves the holders where they are when the old name is in use again; the answer says so (`inUse`).
- **What cannot be put back is named, never passed over**, with the reason and what to do. An item somebody else changed in the meantime is left as they left it and named.
- A customization package that did not exist before the install is removed again in both cases. It stays when somebody changed one of its items or added one in the meantime, or when people already hold a new position or permission set of it. It also stays when its content cannot be read at that moment. Then what somebody changed or added stays as they left it, and a new position or permission set that people already hold stays with the file's content, live. The answer names each of them (`error.details.addedMeanwhile` lists the added items).

**What an undo does not take back**

After a late failure, `error.details.undone.leftBehind` lists these, and the message names each one with its item:

- **A stored credential of a flow** that the file's version removed or replaced. It cannot be put back, also when the flow itself was the item that failed: enter it again. A credential the file added to a flow that had none is cleared.
- **Holders of a renamed position** whose assignment, or whose new position, somebody changed in the meantime, or whose old name is in use again. They stay as they are now. Everyone else moves back.
- **The table of a new object, and the columns and indexes the file added to or changed in a table.** The object or field itself is gone. A package that is removed whole takes the tables of its own objects along.

The file's content was also live for a short time, so a flow or a hook may have run on it.

`error.details.written` is now empty when the check refuses the file. After a late failure it lists what the install had written before it was put back, not items that are live.

For code that uses `@objectstack/metadata-protocol`: `judgeMetaItemSave` takes the items a request writes before the judged one, answers for a flow without storing its credential instead of throwing, and says with `leftToWrite` when only the write itself can judge an item. `undoableMetaItemSaves` is new: it saves items through the save door, can put all of them back, and answers what it left. `@objectstack/core` has the optional `recordPositionMoves` beside the holder counts of `bindCatalogNameHolderReaders`, which `@objectstack/plugin-security` binds, so that an undo can move the holders of a renamed position back.
