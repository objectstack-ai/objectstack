---
'@object-ui/plugin-detail': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

feat(plugin-detail): a rich text value is written formatted on the record page, with a Source toggle for its HTML

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone editing a `richtext`, `markdown` or `html` field in place on a record page.

- **`richtext` in the long-content panel.** Clicking a `richtext` value opens the formatted editor (the toolbar the record form already uses) instead of an HTML source box. The panel's "Write | Preview" toggle is replaced for this type by a **Source** toggle at the header's right, which shows the raw HTML; an edit there is what the editor shows when toggled back. The panel's rules hold inside the editor: Ctrl/Cmd+Enter saves, Esc over a change asks first, and the link popover counts as part of the panel. Expand opens the same editor in the fullscreen dialog. `markdown` and `html` keep "Write | Preview".
- **Fullscreen fills the dialog.** In the panel's fullscreen dialog the editor now fills the body down to the footer; before, the source box took half the screen and left an empty band under it.
- `@object-ui/fields`: `RichTextField` and `RichTextSourceField` take `fill`, for a host that gives the editor a box to fill. Ctrl/Cmd+Enter in the formatted editor now reaches the host unprevented, so a host that saves on it (the record page panel) does.
- `@object-ui/i18n`: the "Source" label in all 11 languages (`detail.longContentSource`).
