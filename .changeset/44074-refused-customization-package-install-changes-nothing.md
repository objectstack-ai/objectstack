---
'@objectstack/cloud-connection': patch
'@objectstack/metadata-protocol': patch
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
- **What cannot be put back is named, never passed over**, with the reason and what to do. An item somebody else changed in the meantime is left as they left it and named.
- A customization package that did not exist before the install is removed again in both cases. It stays only when somebody changed one of its items in the meantime, with that item in it.

**What an undo does not take back**

- After a late failure, the file's content was live for a short time. A flow may have run on it.
- A column that a new field added to a table stays in the table. The field itself is gone.

`error.details.written` is now empty when the check refuses the file. After a late failure it lists what the install had written before it was put back, not items that are live.

For code that uses `@objectstack/metadata-protocol`: `judgeMetaItemSave` takes the items a request writes before the judged one, answers for a flow without storing its credential instead of throwing, and says with `leftToWrite` when only the write itself can judge an item. `undoableMetaItemSaves` is new: it saves items through the save door and can put all of them back.
