---
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
---

fix(plugin-detail,app-shell): the record 动态 tab, a field's change history card and the workbench home feed draw a rich text or markdown change as plain text, and the home feed reads an empty side as the record tab does

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who opens a record's 动态 (Activity) tab, a field's 修改历史 (Change history) card (the history button beside a field on the record page, or a grid cell's Change history item), or the workbench home's activity card after a `richtext`, `html` or `markdown` field changed.

- **Before:** all three surfaces printed the stored markup as the change, for example `说明: ∅ → <p>回电要点：<strong>报价</strong></p><ul>…`, and a markdown change printed its `#`, `**` and `-` with the line breaks run together. The home feed also printed the audit writer's empty marker `∅` where the record tab already reads 空 / "Empty".
- **Now:** a side of such a change reads as its plain text, tags and markdown syntax taken out, line breaks kept, and a list item keeps a bullet or its number: `说明： 空 → 回电要点：报价` / `• 确认交期`. The record tab and the change history card keep their existing 展开 control for a long or multi-line side. The home feed draws the change the record tab's way (the field label, the word for empty, each side) and cuts each side to its first two lines so a long old value cannot push the new one out of the row.
- The plain text is extracted, never rendered: nothing stored is drawn as markup on any of these surfaces, so a `<script>` or an event attribute stored in an `html` field is dropped with its tag and never runs. The extraction takes time linear in the value's length, so a long or deliberately malformed value cannot stall the page.
- Other field types keep their served text unchanged.
- New on `@object-ui/plugin-detail/core`: `activityFieldChangesOf`, `useFieldChangeWording` and `fieldValuePlainText`, the readings these surfaces share. `ActivityItem` gains an optional `fieldChanges`.
