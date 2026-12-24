---
'@objectstack/cloud-connection': patch
'@objectstack/metadata-protocol': patch
---

fix(cloud-connection): the organization customization package installs whole or not at all, and one answer names everything in its way

Clause-②: yes (widening)
Metadata-protocol: none

Installing the export of an organization's positions and permission sets into another environment (`POST /api/v1/marketplace/install-local`) saved the items one by one. The first item refused ended the install: the sets before it stayed published, the rest were missing, and the answer named that one item only.

- **Checked first.** Every position and permission set is now asked of the save door before the first one is written. If any is refused, the answer is one `422 INVALID_METADATA` and no position or permission set is written. `error.details.refused` lists every refused item with its own code and sentence, and for a permission set every object it grants on that this environment does not have (`missingObjects`). The message names them too, with both ways out: install the app those objects belong to and install again, or take the named sets, or their grants, out of the file. When the environment had no organization customization package, the refused install leaves an empty one, and the answer says so.
- **Copies of a built-in permission set install.** A copy of `member_default` carries the platform's own grants on objects of optional services (`sys_comment`, for example), and was refused in an environment identical to the one it came from. A grant on a missing object is now accepted when a permission set the platform ships in that environment grants on the same object. A grant on any other missing object is still refused, unless the environment's organization customization package already holds a published set of the same name that grants on that object (the save's own rule, as before), and no other set made in the environment adds to what is accepted.

`error.details.written` and `notWritten` remain for one case: a write that fails after the check passed, because something changed in between or the store failed.

`@objectstack/metadata-protocol` exports `judgeMetaItemSave`, which answers what `saveMetaItem` would answer for one item and writes nothing.
