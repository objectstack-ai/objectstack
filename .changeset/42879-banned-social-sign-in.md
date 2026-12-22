---
'@object-ui/console': patch
---

fix(console): a disabled account's social or single sign-on reads that the account is disabled, not that the link expired

Clause-②: no
Metadata-protocol: none

When a disabled account signed in with a social provider or single sign-on, the login page said the sign-in link had expired and to try again, although every retry is refused the same way. It now shows the sentence the password sign-in already shows: the account is disabled, and an administrator can enable it again. The technical details under the banner are unchanged.
