---
'@object-ui/auth': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): sign-in pages go on only to a path inside the app, and a password change signs out the other devices

Clause-②: yes (widening)
Metadata-protocol: none

The Console's sign-in, sign-up and set-password pages, and the callbacks they hand to single sign-on and email verification, now read the address to go on to by one rule: a path inside this app. Any other address goes to the Console home. `@object-ui/auth` exports that rule as `isInAppPath`, for a host that builds its own sign-in page.

The change-password form on the profile page, the forced change at sign-in and the expired-password screen show a **Sign out other devices** box. It is ticked to start with, and the change then ends the account's other sessions. Clear it to keep them for that change. The person stays signed in, in the organization they were working in. `LoginFormLabels` gains the optional `forcedPasswordChangeSignOutOthersLabel`, and the locale packs gain the box's label under `auth.login` and `auth.passwordChange`.

No metadata changed. Nothing to migrate.
