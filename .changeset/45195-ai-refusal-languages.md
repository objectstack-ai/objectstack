---
'@object-ui/i18n': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

fix(plugin-chatbot): the notice under the chat box when AI credits are used up, and its button, show every platform language the server writes

Clause-②: yes (widening)
Metadata-protocol: none

A chat message refused because the AI allowance is used up carries its sentence and button label in several languages. The chat kept only English, Simplified Chinese, Japanese and Spanish, so any other reader saw English even when the server sent their language, and it dropped the whole copy when one of those four was missing or spelled another way (`zh-CN`, `ja-JP`, `es-ES`). It now keeps every language of the platform locale table under either spelling. Only a missing English sentence refuses the copy.

A reader whose language the server left out sees English, and a Traditional Chinese reader the Simplified sentence, as before.

`@object-ui/i18n` gains `readServerCopy`, `serverCopyFor` and the type `ServerCopy`: the one rule for copy the server writes in several languages. The "AI has stopped" banner in `@object-ui/app-shell` uses it too and reads as before.
