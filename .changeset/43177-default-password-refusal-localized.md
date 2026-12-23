---
'@objectstack/plugin-auth': patch
'@object-ui/auth': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(plugin-auth, console): the refusal of a default password is shown in the reader's language

Clause-②: yes (widening) — widened face: `details.cause: 'dev_seed_password'` on two plugin-auth refusals; `refusalText` and `refusalSentence` exported from `@object-ui/auth`; two new keys in `@object-ui/i18n`, `auth.login.errors.defaultPasswordChoice` and `auth.login.errors.defaultPasswordSignIn` (its TranslationKeys and all eleven locale packs)
Metadata-protocol: none

A server outside development mode refuses the development seed password, when someone signs in with it and when someone chooses it. The console showed the server's English sentence for both in every language, because each refusal shares its error code with others.

Both refusals now carry `details: { cause: 'dev_seed_password' }` beside their unchanged status, code and message. The console reads that cause and shows a localized sentence in all 11 languages: on sign-in and the forced password change that follows it, sign-up, forgotten and reset password, set password, first-run setup, an invitation accepted with a new password, the expired-password screen and the profile page. A client that reads only the code sees no change.

`refusalText(error, messages)` and `refusalSentence(error, messages)` are now exported from `@object-ui/auth`: they look up `CODE:cause` first, then `CODE`. The phone sign-in, phone reset and one-step invitation calls of its client now carry the refusal's `details` on the thrown error, as the other calls already did.
