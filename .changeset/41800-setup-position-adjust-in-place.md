---
'@object-ui/app-shell': patch
---

feat(app-shell): Setup's position page adjusts an installed app's position in place — add or remove permission sets, add a single permission, marked 已调整, compared with and restored to the app's default

Clause-②: no
Metadata-protocol: none

On an installed app's position, an admin who may author metadata now gets the controls an own position has, written as the app pair's `position_extension` row (ADR-0168 D3.2), never as the app's `position` item:

- **添加权限集** searches every package's permission sets in one list (no package switcher) and writes the chosen set with its package (`addSets[].package`). **移除** on a set the organization added drops its entry; on one of the app's own sets it records it in `removeSets`, and a grey line 「〈权限集〉 — 已从这个岗位移除」 offers **恢复**.
- **添加权限** (能做什么 tab, and 「或者只加单项权限」 in the picker): one object, its operations and a record scope. It writes the position's supplemental set 「〈岗位名〉· 补充权限」 (`position_NAME_extra`, one per position), then the extension entry that adds it. Later single permissions go into the same set. Removing the last one drops the reference and then deletes the set. When the second write fails after the first landed, the dialog says the set grants nothing yet and offers a retry of that write alone.
- An adjusted position is marked **已调整** in the list and on its page, with a line comparing it to the app's default. **更多 → 对照应用默认** shows the two columns (now / app default), differences only. **更多 → 恢复为应用默认** deletes the row; it offers to delete a supplemental set no position uses any more.
- Every change goes through a save dialog that says what it adds and removes and which delegated administrators lose reach over the position (a set off their allowlist, ADR-0168 M3), with the two ways back. The dialog carries typed slots for the people holding each delegate set and for the per-person impact; nothing fills them yet.
- Writes use the position edit's pins: start from the row as authored, never over a draft pending from elsewhere, the first write pinned `If-None-Match: *`, an edit's publish pinned to the row read. The pair's id comes from the ensure door's answer.

The anchors (everyone, guest), platform positions and a caller without the authoring capability see no new control. A read-only caller sees the adjusted lists.
