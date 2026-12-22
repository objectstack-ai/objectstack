---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): Create User and Set Password explain a refused password in the administrator's language

Clause-②: yes (widening)
Metadata-protocol: none

In Setup → Users, a password that Create User or Set Password refused was explained in English in every language. `POST /api/v1/auth/admin/create-user` and `POST /api/v1/auth/admin/set-user-password` now add a `userMessage` in the language of the request's `Accept-Language` to that refusal, and the dialogs show it. This covers the development default password, a password with too few kinds of character, and one that is too short or too long; the last two name the limit. All eleven languages of the Console are written, and a request that names no language, or another one, is answered in English.

`code`, `message`, `details` and the status do not change.
