---
'@objectstack/plugin-auth': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(auth): a password with too few kinds of character is explained in the reader's language when it is chosen

Clause-②: yes
Metadata-protocol: none

When the password complexity rule was on, sign-up, password reset, password change, the first administrator's setup and the one-step invitation page explained a refused password in English in every language. They now show a sentence in the Console's language, in all eleven languages it ships.

The refusal keeps its status, its code `PASSWORD_POLICY_VIOLATION` and its message, and now carries `details.cause: 'password_complexity'`. A client can use it to tell this refusal from the one for the development default password (`details.cause: 'dev_seed_password'`), which has the same code. A cause the Console does not know still shows the server's sentence.
