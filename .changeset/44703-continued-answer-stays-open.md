---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): after Continue, the text just added stays on screen and starts its own paragraph

Clause-②: no
Metadata-protocol: none

Pressing Continue under a long answer streamed the rest into the same answer, which then folded back to its first part: the text the person had asked for was hidden behind "Show full answer". The new text was also joined to the last sentence before it, with a literal `****` where one ended and the other began in bold.

- An answer that Continue added text to is not folded when it finishes. A Collapse button under it folds it.
- The added text starts a paragraph of its own. Charts in the answer keep their place.

An answer nobody continued looks and folds as before, and so does a conversation after a reload. The message `uiMessageToChatMessage` maps carries `continued: true` on such an answer, and `MessageResponse` takes `defaultExpanded`. Nothing to migrate.
