---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): a refused confirmation in the chat shows the server's sentence for the person, not the error code

Clause-②: no
Metadata-protocol: none

When a person confirms a change the assistant proposed and the server refuses it, the card now shows `error.userMessage` when the answer carries one. Confirming a change to a record locked by a pending approval used to show the raw `RECORD_LOCKED: …` text. Without a `userMessage` the card shows `error.message`, as before. The `error` that `useHitlInChat` hands to `onDecided` is still the server's `message`.
