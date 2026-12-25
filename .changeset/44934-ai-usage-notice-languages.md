---
'@object-ui/app-shell': patch
---

fix(app-shell): the "AI has stopped" banner, the credit notice and their buttons show every platform language the server writes

Clause-②: no
Metadata-protocol: none

The console kept only English, Simplified Chinese, Japanese and Spanish of the sentences and button labels in `GET /api/v1/ai/usage`, so a reader in any other language saw English even when the server sent their language. It now keeps every language of the platform locale table, whether the server spells it with the platform's tag or an alias of it (`zh`, `zh-CN`, `ja-JP`).

A reader whose language the server left out sees English, and a Traditional Chinese reader the Simplified sentence, as before. One missing language no longer hides the whole notice; only a missing English sentence does.
