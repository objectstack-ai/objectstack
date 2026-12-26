---
'@object-ui/plugin-chatbot': patch
---

fix(ui): the chat keeps the question, the answer and the draft review card when its thread is redrawn

Clause-②: no
Metadata-protocol: none

- A Regenerate the service refused (a rate limit, or no connection) took the question and its only answer off the screen until a reload. The thread now stays as it was and the refusal is said. A refused Retry of a question nothing had answered keeps the question, with its Retry.
- A refused Regenerate, Retry or Continue no longer puts the question, which was already sent, back in the composer.
- The card that lists the drafts a turn saved, with its Publish buttons, left the screen when the stored thread replaced the streamed one: after a Stop, a broken stream, a Retry or a Regenerate. It now stays under that turn's last answer, and a draft already published from it stays "Published". A page reload still draws no card.
