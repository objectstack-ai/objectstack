---
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/console': patch
---

fix(i18n): every customer text says "system", not "environment", and the account pages have one word for an account

Clause-②: no
Metadata-protocol: none

- The texts of the console that a customer reads say "system" (「系统」), in all 11 languages: the marketplace and its install dialog, creating an organization, the AI credits, the sign-in refusals, the time zone notice and others. An organization has exactly one system, so a text that spoke of several environments, or of a production environment, now speaks of the one system.
- "Environment" stays where a developer or an operator reads it: environment variables, a change that reaches another environment by a command, a code plugin that a hosted runtime does not run.
- Sign-in, sign-up, the profile and the invitation pages say 「账户」 throughout in Chinese and "аккаунт" in Russian. They mixed two words for one thing.
- No key is added or removed.
- The English sentences that the console, the fields and the sign-in page keep in their own code say the same as the language pack.
