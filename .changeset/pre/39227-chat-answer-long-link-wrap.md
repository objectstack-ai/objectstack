---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): a long link in an assistant answer wraps in place instead of dropping below its list bullet

Clause-②: no
Metadata-protocol: none

With link safety on, streamdown draws every link in an answer as a `<button>`, and a browser lays a button out as one unbreakable inline-block whatever its `display` says. A link longer than the rest of its line (a long policy or record title in a list of sources) dropped below the bullet onto a line of its own, and the text after it moved down a line too. The answer now gives a link button `display: contents`, so its label flows and wraps as ordinary inline text after the bullet. The color, underline and click handling are unchanged.
