---
'@object-ui/plugin-grid': patch
---

fix(ui): a bulk action that runs once for the selection no longer counts a paused or refused flow as succeeded

Clause-②: no
Metadata-protocol: none

- A bulk action with `execution: 'aggregate'` whose flow stops at a screen now reports its records as waiting for input, also after the person cancels that screen. Before, the result said that all of them had succeeded.
- When the flow ends `refused`, the result counts the records as refused and shows the flow's sentence once. Before, it said that all of them had succeeded, with the sentence in a second window on top.
