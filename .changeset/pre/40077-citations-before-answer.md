---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): cited passages are no longer listed before the answer has begun

Clause-②: no
Metadata-protocol: none

- An answer's verified record citations reach the chat before its first word. Until then the message listed every cited passage as a chip, and the list went away once the answer quoted them. A turn now lists its citations only once it draws an answer: text, a question card, or, when the turn has ended, a chart or a draft review. The same holds for a conversation opened while its turn still runs.
