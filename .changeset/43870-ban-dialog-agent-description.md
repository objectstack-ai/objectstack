---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the ban dialog on an AI service account says what the ban does to that account

Clause-②: yes (widening)
Metadata-protocol: none

On an AI service account's row the dialog showed the sentence written for a person: signed out, unable to sign in, and the accounts, OAuth applications and SCIM credentials a person holds. It now says that the account's API keys are refused until it is resumed, that only a platform administrator can resume it after this ban, and that the same keys then work again. A person's row reads as before. One new key, `console.banDialog.agentDescription`, in every language pack.
