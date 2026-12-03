---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): a user turn's images are drawn whole, above the bubble, and open in a preview

Clause-②: no
Metadata-protocol: none

A user turn's images were cropped to a fixed 96×96 square, framed inside the message bubble (an empty bubble for a turn that was only files), and a click opened them in a new browser tab. Now:

- an image is drawn whole at its own proportions: one image up to 240px tall, several as a row of smaller tiles (up to 112px tall) that wraps;
- the files sit above the bubble, and a turn that was only files draws no bubble;
- a plain click on an image opens a preview over the page (Esc or a click outside closes it); a modified click still opens a tab, and other files (a PDF) keep opening in a tab.
