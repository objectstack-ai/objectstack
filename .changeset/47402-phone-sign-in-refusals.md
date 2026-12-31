---
'@object-ui/app-shell': patch
'@object-ui/auth': patch
'@object-ui/i18n': patch
---

fix(console): a refused phone sign-in reads in the user's language

Clause-②: no
Metadata-protocol: none

- Signing in with a phone number and a wrong password showed "Invalid phone number or password" in English in every language. It now shows a translated sentence, with the same advice on the pause and on resetting the password as an email sign-in.
- A verification code entered for a number no account holds also reads in the user's language.
- `createAuthClient` gives these two errors a `code`: `INVALID_PHONE_NUMBER_OR_PASSWORD` and `PHONE_NUMBER_NOT_EXIST`.
