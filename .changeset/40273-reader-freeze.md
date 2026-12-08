---
'@object-ui/app-shell': patch
'@object-ui/plugin-chatbot': patch
---

fix(console): the record reader no longer freezes on a body with a large table

Clause-②: no
Metadata-protocol: none

- Opening a cited passage in a body of several thousand table cells blocked the page for seconds: every text block was compared with every other one, once per cited passage. Each block is now asked only about its own subtree, and the same blocks are found.
- Clicking another passage of the same body moves the mark without drawing the body again.
