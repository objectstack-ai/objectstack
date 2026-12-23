---
'@objectstack/plugin-auth': patch
---

fix(auth): four refusals of the set-owner door reach the person in their language

Clause-②: no
Metadata-protocol: none

An administrator who used the Console in a language other than English and set an AI service account's accountable owner read the door's refusal in English, in most cases with a raw user id in it.

`POST /api/v1/auth/service-account/set-owner` now answers four refusals with a `userMessage` in the request's `Accept-Language`, as the resume door does: the person named is not a member of the account's organization, that person's account is disabled, the AI service account is retired, and the caller is not an administrator. The Console shows it in place of the English `message`. It names no user id, and a language the door does not hold is answered in English. `code`, `status`, `message` and `fields` are unchanged.
