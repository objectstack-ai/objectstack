---
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

feat(chatbot): a mermaid block in a chat answer is drawn as a diagram the reader can enlarge, reorient and download

Clause-②: no
Metadata-protocol: none

A fenced `mermaid` block in an assistant answer used to show as a code box of arrow syntax. It is now drawn by `AnswerDiagram`, registered for the `mermaid` language through streamdown's `plugins.renderers` in `CHAT_MARKDOWN_PLUGINS`:

- A flowchart reads left to right when the answer column is at least 560px wide and top to bottom when it is narrower, whatever direction the model wrote; a control beside the diagram switches it by hand.
- The inline view is capped at `min(180px, 25vh)` and fades out when cropped; a click, Enter or Space opens the full diagram in a dialog. The wheel and a drag still scroll the conversation.
- Download saves a PNG in the light theme on white at 2x, named after the diagram's `accTitle` when it has one.
- Mermaid loads on the first diagram and renders with `securityLevel: "strict"`. A source it cannot parse shows its text under a short notice; an incomplete block while the answer streams shows a placeholder.
- An answer that carries a diagram takes the full column width.

`@object-ui/plugin-chatbot` now depends on `mermaid` directly. Its strings are the new `chatbot.answer.diagram*` keys, added to every shipped locale pack.
