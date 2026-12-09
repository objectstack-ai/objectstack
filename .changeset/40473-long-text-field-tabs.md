---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
---

feat(record-page): each markdown, rich-text or HTML field gets a tab of its own on the default record page

Clause-②: yes (widening)
Metadata-protocol: added

Who sees it: anyone opening a record whose object has a `markdown`, `richtext` or `html` field on the standard (synthesized) record page, and the admin arranging that page's tabs in design mode.

- **A tab per long-text field.** Each such field leaves the overview and the field tabs and is drawn in a tab of its own, titled with the field's label. Unplaced, these tabs lead the tab strip in field-definition order, and on a wide full page the first one is open beside the pinned overview. On a narrow page or a phone the overview stays the first tab and the long-text tabs follow it, ahead of the related tabs. A `textarea` field and a hidden field stay where they were.
- **Empty state and editing.** An empty field's tab says so and offers 「Add FIELD」 to a reader who may edit it; a filled one offers 「Edit」. Both open the field's existing long-content editor.
- **`relatedLists` accepts `field:FIELD`.** An object's `relatedLists` may name `field:FIELD` to place that field's tab among the other tabs. The object refuses the entry when FIELD is not a `markdown`, `richtext` or `html` field of the object. `os validate` accepts it as a tab, not a child list.
- **Design mode moves them.** The record-tabs editor lists the long-text tabs beside the related tabs. They can be dragged but not hidden or renamed. A moved tab is saved as its `field:FIELD` entry; tabs left in their default leading order write nothing.
- **A cited section opens the tab.** An assistant citation (`?section=`) of a heading inside a long-text field opens that field's tab first, then marks the heading.
