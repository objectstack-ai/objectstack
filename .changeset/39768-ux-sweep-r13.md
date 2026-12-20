---
'@objectstack/plugin-audit': patch
---

Clause-②: no
Metadata-protocol: none

The activity feed now reads a long rich text, HTML or markdown change as words before it shortens it. A value heavy with markup (mention chips, inline styles, long link addresses) keeps every word the length limit allows, and a value whose first tag runs past the limit (an inline image, a long style attribute) shows its words instead of a lone ellipsis. This holds for the stored one-line summary and for the change line a record page draws. A shortened side is kept as markup that reads back to exactly those words, so each face still reads it once. Values within the limit, and rows already written, are unchanged.
