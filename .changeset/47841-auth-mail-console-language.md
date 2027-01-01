---
'@objectstack/plugin-auth': patch
---

Clause-②: no
Metadata-protocol: none

fix(plugin-auth): a sign-up in the Chinese Console gets the verification mail in Chinese

The Console states its own language as `Accept-Language: zh-Hans`, and the auth mail knew only `zh-CN` and `zh`, so the mail went out in the deployment's default language. The request's language is now read through the platform locale table: `zh-Hans`, `zh-Hans-CN`, `zh-SG` and `zh-CN` all pick the Simplified Chinese mail for verification, password reset, magic link and the address-change notice. Traditional Chinese (`zh-Hant`, `zh-TW`) and a language with no mail template still take the deployment default.
