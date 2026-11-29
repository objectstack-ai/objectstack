---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): the steps of one AI answer read as one answer, with one "How this was computed" block

Clause-②: no
Metadata-protocol: none

The conversation store keeps each step of an agent answer as its own assistant message, so a reloaded answer that called several tools showed several prose-less messages in a row: each only a step line, some with their own "How this was computed" block. Each was spaced like a separate reply. Adjacent assistant messages with no body (no prose, chart, question, record citations or draft review) are now drawn as one group: their step lines sit at the spacing used inside a message, and the group shows one "How this was computed" block holding every step's sources in call order. A user message or an assistant message with prose ends the group, so the gap between separate turns is unchanged, and a single prose-less message renders as before.

Nothing to migrate.
