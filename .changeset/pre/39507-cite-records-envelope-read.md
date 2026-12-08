---
'@object-ui/plugin-chatbot': patch
---

chore(chatbot): a stored `cite_records` result is read through `parseResultEnvelope` alone

Clause-②: no
Metadata-protocol: none

No behaviour change. Reading a stored message's verified citations back off its last `cite_records` result had a second unwrap of the `{ type: 'text', value }` envelope. `parseResultEnvelope` already removes that envelope, so the extra unwrap is gone.
