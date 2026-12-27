---
'@object-ui/plugin-chatbot': patch
---

fix(ui): the chat keeps the question, the answer and the draft review card when its thread is redrawn

Clause-②: no
Metadata-protocol: none

- A Regenerate the service refused (a rate limit, or no connection) took the question and its only answer off the screen until a reload. The thread now stays as it was, and a "Response failed" notice gives the reason, with a Retry that runs that turn again. A refused Retry shows the same, also under a question nothing had answered. A refused Continue shows the notice without Retry; its Continue stays under the answer.
- A refused Regenerate, Retry or Continue no longer puts the question, which was already sent, back in the composer, and no longer says that a message is kept there.
- The card that lists the drafts a turn saved, with its Publish buttons, left the screen when the stored thread replaced the streamed one: after a Stop, a broken stream, a Retry or a Regenerate. It now stays under that turn's last answer, and a draft already published from it stays "Published". A page reload still draws no card.
