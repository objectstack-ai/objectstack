---
'@object-ui/plugin-detail': patch
'@object-ui/components': patch
'@object-ui/i18n': patch
---

feat(plugin-detail): Markdown, HTML and rich text are edited from the record page in an editor panel with a preview

Clause-②: yes
Metadata-protocol: none

Who sees it: anyone who edits a `markdown`, `html` or `richtext` field on a record page.

- **Before:** a click on a `markdown` value opened a bare source text box over the rows below it, with no preview and no visible save. `html` and `richtext` could not be edited on the record page at all.
- **Now:** one click on any of the three opens an editing panel: the field's label, a Write | Preview toggle and an Expand button on top, the source editor below, and Cancel / Save in a footer with the keyboard hint. Preview draws the value the way the page will show it; HTML goes through the same sanitizer as the read face, so a `<script>` never runs. Enter is a new line; Cmd/Ctrl+Enter, Save or a click outside saves; an unchanged value writes nothing. Esc over a changed value asks "Discard changes?" first. Expand moves the editing into the fullscreen editor, where Save writes once and Cancel returns to the page. In the header's Edit, `html` and `richtext` now edit as a multi-line source text box, like `markdown`.
- `FullscreenEditor` (`@object-ui/components`) takes an optional controlled `open` / `onOpenChange` (no expand button drawn) and a `commitLabel`; left out, it behaves as before.
- New labels for the panel in all 11 language packs.
