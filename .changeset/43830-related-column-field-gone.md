---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/i18n': patch
---

feat(plugin-grid): a list column that shows a field of the related record says when that field no longer exists

Clause-②: yes (widening)
Metadata-protocol: none

- **To a person who may edit lists** (they hold `manage_metadata`), a column such as `account.segment` whose field was deleted or renamed on the related object is headed "Account › Segment (field no longer exists)", in the list, in the short list of a page block and in the field lists, in every console language. A phone card draws no empty field, so it shows neither the column nor the words. They can hide or remove it there.
- **To anybody else** the column is not drawn. The server leaves a field a person may not read out of the definition it serves them, so the console cannot say whether the field is gone or withheld, and it says neither. Before, the column stood empty under a name made from the field's machine name.
- Where the server does not report the person's capabilities, nothing changes. A field a switched-off package adds is not called gone, and neither is the related record's `id`.

**For hosts:** `RelatedColumnFace` of `@object-ui/plugin-grid` gains `header(own?)`, the header a list draws for the column, by the view's own label when it gives one.
