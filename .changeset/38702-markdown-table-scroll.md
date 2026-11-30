---
'@object-ui/fields': patch
'@object-ui/plugin-markdown': patch
---

fix(ui): a wide markdown table scrolls inside its own box instead of squeezing its cells or scrolling the page

Clause-②: no
Metadata-protocol: none

A GFM table in a `markdown` field on a record page (the document face, e.g. through `record:details`) and in the `markdown` component of `@object-ui/plugin-markdown` was drawn straight into the prose box. A table with many columns was squeezed to the text column, so CJK cells broke one character per line; a wider one overflowed the prose box and scrolled the whole page sideways, header and tab bar included.

- Each table is now drawn in its own `overflow-x-auto` box bounded by the text column (`max-w-full`), so a table wider than the column scrolls inside that box.
- Every header and body cell keeps a minimum width of `6em` (four CJK characters after the cell padding), so a short phrase stays on one line and a many-column table scrolls instead of breaking its cells. Longer cell text still wraps; paragraphs keep `break-words`.
- A markdown value in a grid cell (the cell face) is drawn as before.

Nothing to migrate.
