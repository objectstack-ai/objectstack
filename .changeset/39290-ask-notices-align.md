---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): on the app AI page, the "Response failed" banner and the composer's other notices line up with the input

Clause-②: no
Metadata-protocol: none

On the plain surface (the app's `ai:chat` page) the composer is a centred, width-capped column, but the notices above it — the "Response failed / Retry" banner, the "message not sent" notice and the refused-attachment notice — spanned the whole panel from its left edge. They now sit in the composer's centred column, edge to edge with the input. The rail keeps its full-width notices, and a pane with no notice draws no extra column.
