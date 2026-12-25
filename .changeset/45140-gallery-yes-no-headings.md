---
'@object-ui/plugin-list': patch
---

fix(ui): a gallery grouped by a yes/no field heads its sections Yes and No, not true and false

Clause-②: no
Metadata-protocol: none

A gallery grouped by a yes/no field now heads each section with the word the grid's group heading draws for the same value, in the reader's language: "Yes" and "No", 「是」 and 「否」. Before, the headings read `true` and `false` in every language. The sections stay in the same place, and an empty value keeps its present word.
