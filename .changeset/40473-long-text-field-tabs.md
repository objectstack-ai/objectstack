---
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(record-page): each markdown, rich-text or HTML field gets a tab of its own on the default record page

Clause-②: yes (widening) — new `@object-ui/plugin-detail` exports (`buildLongTextTabItems`, `longTextTabFields`, `RECORD_TAB_OVERVIEW`, the `RecordPageLongTextTab` type and the optional `longTextTabs` member of `DefaultPageColumns`) and one new key (`detail.longTextTabAdd`) in every published @object-ui/i18n pack; no spec change
Metadata-protocol: none

Who sees it: anyone opening a record whose object has a `markdown`, `richtext` or `html` field on the standard (synthesized) record page.

- **A tab per long-text field.** Each such field leaves the overview and the field tabs and is drawn in a tab of its own, titled with the field's label. These tabs are fixed at the front, as an object's field tabs are: right after the overview, in field-definition order, ahead of the field tabs, related lists and built-in tabs. An object's `relatedLists` does not move or hide them, and the reader's own tab arrangement does not either. On a wide full page the first one is open beside the pinned overview. On a narrow page or a phone the order is the same: the long-text tabs come first, ahead of 「Details」, and the first one is the tab open by default; a link that names another tab still opens that tab. An object with no long-text field, or one that declares `pinOverview: false`, keeps 「Details」 first and open. A `textarea` field and a hidden field stay where they were.
- **Only the tabs the reader may see.** A field the reader may not read, or whose own `visibleWhen` hides it on this record, draws no tab.
- **Empty state and editing.** An empty field's tab says so and offers 「Add FIELD」 to a reader who may edit it; a filled one offers 「Edit」. Both open the field's existing long-content editor.
- **A cited section opens the tab.** An assistant citation (`?section=`) of a heading inside a long-text field opens that field's tab first, then marks the heading. A citation of a field 「Details」 draws opens 「Details」 where a long-text tab leads.
- The tab's 「Add FIELD」 action is translated in every shipped language pack.
