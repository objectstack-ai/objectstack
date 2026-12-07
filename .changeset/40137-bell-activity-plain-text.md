---
'@object-ui/app-shell': patch
---

fix(app-shell): the bell's Activity tab, the full-page inbox's Activity tab and the `ActivityFeed` panel draw a rich text or markdown change as plain text and read an empty side as 空 / Empty

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who opens the bell and its 活动动态 (Activity) tab after a `richtext`, `html` or `markdown` field changed, and any host that mounts the published `ActivityFeed` panel with `sys_activity` rows.

- On a desktop the bell opens the full-page inbox (收件箱), where the Activity tab's list rows and the heading of the right pane both showed the change; on a phone the bell opens a sheet with the same tab. All three now read the same way.
- **Before:** these surfaces printed the server's sentence as stored, for example `说明: ∅ → <p>回电要点：<strong>报价</strong></p><ul>…`: the stored markup, markdown's `#`, `**` and `-`, and the audit writer's empty marker `∅`.
- **Now:** a change reads as the record page's 动态 tab and the workbench home feed read it since the previous release: the field label, 空 / "Empty" for an empty side, and a rich-content side as its plain text (`说明： 空 → 回电要点：报价`), each side cut to its first two lines and 120 characters so a long old value cannot push the new one out of the row. The phone sheet's row stays one line cut with an ellipsis and now carries the whole line as its hover title; the full-page list keeps its two-line clamp; the `ActivityFeed` panel keeps the line breaks.
- The plain text is extracted, never rendered: a `<script>` or an event attribute stored in an `html` field is dropped with its tag and never runs.
- Other field types, rows with no field-change code, and rows whose object's fields are not loaded yet keep the server's sentence as before. `ActivityFeed` mounted with no metadata provider keeps the server's sentence.
- These surfaces and the workbench home feed share one reading, `useActivityLineText` (`layout/activityLineText.tsx`, internal), over `@object-ui/plugin-detail/core`'s `useFieldChangeWording`; nothing is forked.
