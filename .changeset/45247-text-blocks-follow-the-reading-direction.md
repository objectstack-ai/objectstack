---
'@objectstack/spec': minor
'@object-ui/components': patch
---

feat(spec,ui): a text block with no alignment follows the reading direction, and Korean text breaks between words

Clause-②: yes (widening)
Metadata-protocol: semantic

On a page read in Arabic, the text of an `element:text` block with no `align` stood on the left, away from the headings and cards beside it. It now starts on the side the language is read from. In a language read from left to right nothing moves.

- `ElementTextPropsSchema.align` has no default any more. A parsed block that writes no `align` carries none, where it carried `left`. A side that is written is kept in every language: to hold a text on the left everywhere, write `align: 'left'`.
- Korean text in `element:text`, and in a `text` node that names a `variant`, breaks between words and no longer inside one. A word longer than the line still breaks.
- Labels in the tree, the date pickers, the settings rows, the section headings and the favourites menu start on the reading side too.
