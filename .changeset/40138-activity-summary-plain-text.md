---
'@objectstack/spec': patch
'@objectstack/plugin-audit': patch
'@object-ui/plugin-detail': patch
---

fix(plugin-audit): an activity summary stores a rich text, html or markdown change as plain text

Clause-②: yes (widening)
Metadata-protocol: none

A tracked change to a `richtext`, `html` or `markdown` field used to land in `sys_activity.summary` as raw markup, so an API reader, a notice or an AI answer reading the summary saw tags and markdown syntax. The summary sentence is now composed from the words a reader sees: tags and syntax out, line breaks kept, and a value that reads as nothing (an empty paragraph) as the existing empty marker `∅`; a milestone sentence interpolates a rich token the same way, and one that reads as nothing interpolates nothing. The reading is chosen by the field's declared type; a `textarea` holding markup-shaped text keeps it. The stored summary code keeps each side's value as written, so the console, which reads that side once when it draws the change, still draws it once.

The plain-text reading objectui's change line already used (`fieldValuePlainText`, with `htmlToPlainText`, `markdownToPlainText` and `PLAIN_TEXT_READING_OF_TYPE`) moves to `@objectstack/spec/data`, so the summary and the console's change line take the same reading, each exactly once. `@object-ui/plugin-detail` re-exports it from there under the same names.

Rows written before this change are not rewritten.
