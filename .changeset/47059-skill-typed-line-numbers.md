---
'@objectstack/skills': patch
---

docs(skills): the data skill says that line numbers people type in a line grid stay

Clause-②: no
Metadata-protocol: none

`objectstack-data` (`rules/relationships.md`, "Sort field") said that a line grid renumbers its position field 0, 1, 2 whenever a line is added, removed or dragged, also where the field is listed, and that a number kept by hand needs another name. An agent that followed it gave the field another name, and the grid then kept no order.

It now tells the two cases apart. A position field that is hidden or read-only is renumbered 0, 1, 2. In a `formColumns` column people can type in, their numbers (10, 20, 30) stay when a line is added or removed, and a drag hands the same numbers out in the new order. Only a number that must stay with its line through a drag needs another field name.

Text that repeated another passage is cut in the same file, so its size does not grow. Nothing an author can write changes.
