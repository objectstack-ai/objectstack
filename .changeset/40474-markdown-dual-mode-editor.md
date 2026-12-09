---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

feat(fields): a markdown field is edited visually, with its source one switch away, and still stores Markdown

Clause-②: yes (widening) — 14 new `fields.richText.editor.*` keys in every published @object-ui/i18n pack, and new exports plus a new optional `formatted` prop in @object-ui/fields; patch changeset, seat TIER_DEFAULT L2, the seat lands
Metadata-protocol: none

Who sees it: anyone editing a `markdown` field in a record form, such as a knowledge article's body.

- **Before:** a `markdown` field was a bare source textarea, so a person who does not write Markdown could not add a heading or a list.
- **Now:** the field opens in a visual editor with a toolbar (bold, italic, strikethrough, section and subsection headings, lists, quote, inline code, code block, link, table, divider). A "Visual | Source" switch above it moves to the Markdown source and back, and both modes edit. The browser remembers the choice for every markdown field. The stored value is still Markdown. A value is rewritten only after a real edit in the visual editor, and that first edit writes one canonical style: `#` headings (never underlined ones), `-` bullets, fenced code, unwrapped paragraphs. Opening and saving without an edit writes the stored bytes unchanged.
- **Content the visual editor cannot keep** (images, task lists, raw HTML, footnotes, frontmatter, math, bold around inline code) opens in source mode with a one-line notice, and is saved untouched. The visual mode then says why it is unavailable, and opening it anyway asks for confirmation first, because the first edit rewrites that formatting.
- **Paste:** HTML from Word or a web page keeps its headings, lists, tables, links and bold, and loses its styles. A pasted top-level heading becomes a section heading. Plain text that reads as Markdown is parsed as Markdown. A pasted image is left out, with a notice.
- The editor's labels, notices and confirmation are translated in every shipped language pack.
- The editor loads lazily with the rich text editor, not on the form's first load. `html` fields keep their source editor, and the list grid's cell panel keeps the source editor for every type.
