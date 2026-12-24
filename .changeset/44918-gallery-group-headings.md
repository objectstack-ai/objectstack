---
'@object-ui/plugin-list': patch
---

fix(ui): gallery section headings read as option labels, and each grouping level sorts in its own direction

Clause-②: no
Metadata-protocol: none

A gallery grouped by a select or radio field now heads each section with the option's label, translated for the reader, instead of the stored code: "In Progress", not `in_progress`. A code the options no longer list shows as it is, and an empty value keeps its present word. Sections are still keyed by the stored code, so they stay in the same place.

A gallery grouped by several fields now sorts level by level, each level in its own `order`, as the grid does. Before, every level followed the first level's direction, so Descending on the second level had no effect.
