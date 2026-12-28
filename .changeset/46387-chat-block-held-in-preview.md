---
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

fix(studio): a chat block sends nothing from a preview of its page

Clause-②: no
Metadata-protocol: none

An author who tried a chat block while editing its page in Studio really wrote to the assistant, from Preview and, for the floating chat, from the Design canvas too. All three chat blocks (`chatbot`, `chatbot-enhanced`, `chatbot-floating`) are now drawn there with one sentence above them, "Messages are sent only on the real page, not in this preview.", in all eleven languages. They cannot be typed in or pressed. A floating chat still opens and closes.

On the real page nothing changes.
