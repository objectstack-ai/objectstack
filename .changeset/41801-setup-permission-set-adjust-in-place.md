---
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
---

feat(app-shell): Setup's permission-set page adjusts an installed app's set in place — marked boxes with the app's value, restore one or all, compare with the app's default, a change log

Clause-②: no
Metadata-protocol: none

On an installed app's permission set, an admin who may author metadata now gets **调整** (Adjust). The page edits the set as it is in force (the usage list's composed set, never the app's item alone) and saves it WHOLE to the server's adjustment door (`PUT /security/permission-sets/:name/adjustment`), which stores only the boxes that differ as the app pair's `permission_extension` row. Nothing on the page writes that row through the generic item doors.

- **Tabs in adjust mode.** Objects (operations and the two record scopes), fields, system functions and app visibility are editable; record access rules stay read-only with one line saying so. An entry, a record scope or an app visibility the app's set names can be changed, not taken out. **添加对象** searches by label, offers no platform object, and suggests adding the other app's set to the position instead. The scope selects offer only the depths every build enforces (own, whole organization) plus the depth already in force, until the server says the hierarchy resolver is mounted (risk R12).
- **Marks.** Each box the organization changed is framed, its tooltip names the app's value (「应用默认：允许」) and, while adjusting, offers **恢复**; a changed or added row says 「已调整 · 恢复」 / 「本组织添加 · 移除」. The header reads 「已调整 N 处 · 对照应用默认 · 全部恢复」; **对照应用默认** lists the differing boxes in two columns; **全部恢复** sends the app's own set, which deletes the row. The list marks an adjusted app set 「已调整 N 项」 and a position's supplemental set 「仅此岗位使用」, and judges high privilege on the set in force.
- **Save.** The page asks the door first with `?dryRun=true`, then opens the save dialog with its answer: what the save changes (a widening in bold, 「放宽」), the positions and people it reaches, a prominent line when external members hold the set, a line when delegated admins may hand it out, the two-step tip for taking something away from some positions only, and an optional note. A widening is confirmed by the dialog's button and sent with `confirmWidening: true`; a widening the dry run did not see is asked again in the same dialog. A refusal is shown beside the box it names.
- **调整记录** (Change log) lists each saved version of the row, newest first: who, when, the note, and box by box what changed (read from the server's comparison of adjacent versions), widenings in bold.

`MetadataClient.diff` takes an optional `{ packageId }` to compare one holder's versions (`?package=`), as `history` already does.
