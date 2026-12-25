---
'@objectstack/spec': minor
'@object-ui/plugin-form': minor
---

feat(ui): the title of a `record:line_items` block can be written per language (#44946)

Clause-②: yes (widening)
Metadata-protocol: added

`title` on a `record:line_items` block now takes the label type that `record:related_list.title` takes: plain text, or one text per language, such as `{ en: 'Invoice lines', 'zh-CN': '发票明细' }`. The panel shows the reader's language. Plain text is drawn as before, and a block with no title still reads the localized "Line Items".

<!-- adr-0087: not-required (no-migration-prescription) every title that was valid stays valid and keeps its meaning -->
