---
'@object-ui/components': patch
'@object-ui/plugin-detail': patch
---

fix(ui): a long text in a related list leaves room for the other columns and shows two lines

Clause-②: yes (widening)
Metadata-protocol: none

- On a record page, a long-text column of a related list (text area, Markdown, HTML or rich text) no longer takes up to 400 px before the other columns get theirs. The other columns are sized first, the text takes what is left, and its cell shows at most two lines. This holds for a list shown as a tab and for one in the page's body, in every app, with nothing to set.
- A width the reader dragged still wins, and so do a width and a `wrap` set on a column of a `record:related_list` page block. An object's own list page and the editable line grid are unchanged.
- `@object-ui/components` exports `GridLongTextProvider`, through which the related list names its long-text columns to the table it draws. It is not a setting for app authors.
