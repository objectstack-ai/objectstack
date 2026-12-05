---
'@objectstack/plugin-email': patch
---

fix(plugin-email): the log-only banner on Setup → Email no longer says notification e-mail is recorded in `sys_email`

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator on Setup → Email while no mail provider is saved (the live transport is the development log).

- **The banner now names what is logged:** invitations, password resets and test mail are recorded in `sys_email` as logged (not delivered).
- **It says notification e-mail is skipped, not logged,** until a provider is saved. The notification channel already refused the log transport, so notification e-mail never reached `sys_email`; only the banner's wording changes, in every language Setup → Email speaks. Notification behaviour is unchanged.
