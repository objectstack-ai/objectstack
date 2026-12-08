---
'@object-ui/console': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

feat(fields): a rich text field is edited as formatted text with a toolbar, not as HTML tags

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone filling in or editing a `richtext` field in a record form (and in the form's fullscreen editor).

- **`richtext` opens a formatted editor.** One toolbar row: bold, italic, strikethrough, heading 2, heading 3, bulleted list, numbered list, quote, inline code, link, clear formatting. Typing, bold, lists and links work without seeing a tag. The editor (TipTap) loads in its own chunk when a form first draws such a field, never in the first page load.
- **What it saves is what the read face shows.** The editor writes only elements the read sanitizer keeps, and is seeded with the sanitizer's output, so a saved value renders on the record page the way it was edited. Opening a value and leaving it writes nothing.
- **Nothing stored is lost.** A stored value with markup the editor cannot keep (a table, an image, a styled span, a comment) opens in the HTML source editor with a one-line notice, and saving it keeps that markup.
- **Paste and keys.** Pasted text keeps basic formatting; pasted or dropped images are dropped (there is no upload path here). Ctrl/Cmd+Enter is left to the host rather than written as a line break. The field's `rows`, `placeholder`, `maxLength` (typing past it is stopped; the counter is unchanged) and `label` apply to the editor.
- **Unchanged.** `markdown` and `html` fields keep their source editor. The list grid's cell panel keeps the source editor for all three types; it is the new `RichTextSourceField` export of `@object-ui/fields`.
- `@object-ui/i18n`: the toolbar's labels and the source-mode notice, in all 11 languages (`fields.richText.editor.*`).
- `@object-ui/console`: the editor and its packages (TipTap, ProseMirror) get their own lazy chunk, `fields-rich-editor`, so the console's first load does not carry them.
