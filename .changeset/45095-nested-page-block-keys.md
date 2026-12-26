---
'@objectstack/lint': patch
'@objectstack/spec': patch
---

fix(lint): a wrong setting on a page block inside a card or a tab is reported

Clause-②: no
Metadata-protocol: none

A page component directly in a region is refused for a misspelled or retired key of its own. The same component inside a card, a tab or another container was never checked, so `clasName` or the retired `responsive` was saved without a word and the page did not do what its author wrote.

- **`@objectstack/lint`.** New rule `component-node-invalid`, a **warning** in `os validate`, `os build` and `os lint`, and in the answer to a page save. It judges the nested component with the same schema, and names the path, the nearest known key or the retired key's prescription. Nothing is refused that was accepted before. A widget of your own that reads a key straight off a nested node gets the warning too: write that key inside `properties`, which reaches the widget at every position. `os explain component-node-invalid` says more.
- **`@objectstack/spec`.** `responsive` written inside a block's `properties` was answered with "move it to the component node", where it is refused again. The answer now names `responsiveStyles`, which is what applies per breakpoint.
