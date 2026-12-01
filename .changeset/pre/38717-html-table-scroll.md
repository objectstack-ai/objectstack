---
'@object-ui/fields': patch
---

fix(ui): a wide table in an html or richtext field scrolls inside its own box instead of squeezing its cells or scrolling the page

Clause-②: no
Metadata-protocol: none

A table stored in an `html` or `richtext` field and shown on a record page (the document face, e.g. through `record:details`, or a readonly form field) was drawn straight into the prose box. A table with many columns was squeezed to the text column, so CJK cells broke one character per line; a wider one overflowed the prose box and scrolled the whole page sideways.

- Each table is now drawn in the same box the `markdown` field's document face draws: its own `overflow-x-auto` box bounded by the text column (`max-w-full`), so a table wider than the column scrolls inside that box.
- Every header and body cell keeps a minimum width of `6em`, so a short phrase stays on one line and a many-column table scrolls instead of breaking its cells.
- The box is drawn after the sanitizer has run: what a stored table may carry is unchanged.
- An `html` / `richtext` value in a grid cell (the cell face) is drawn as before.

Nothing to migrate.
