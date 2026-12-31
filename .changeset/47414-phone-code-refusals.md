---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): a refused verification code reads in the user's language

Clause-②: yes
Metadata-protocol: none

- Signing in with a code sent by text message showed the server's English text when the code was wrong, expired, not found or tried too often, and when the phone number was not valid. Each now shows a translated sentence that says what to do next.
- Resetting a password with such a code shows the same sentences.
- The `@object-ui/i18n` language packs gain five keys under `auth.login.errors`: `phoneCodeInvalid`, `phoneCodeExpired`, `phoneCodeNotFound`, `phoneCodeTooManyAttempts` and `phoneNumberInvalid`.
