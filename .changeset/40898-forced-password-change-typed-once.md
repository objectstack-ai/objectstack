---
'@object-ui/auth': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(auth): the sign-in page continues into an administrator's forced password change, so the temporary password is typed once

Clause-②: yes (widening)
Metadata-protocol: none

A person whose administrator created or reset their account with a temporary password used to sign in with it and then meet a full-screen form that asked for the same temporary password again. Now `LoginForm`, after a password sign-in, reads the session once; when it reports `PASSWORD_RESET_REQUIRED` the form asks for the new password (twice) right there and sends the password just typed as the current one, to the same change-password endpoint. The server's rule is unchanged: a password change still proves the current password.

- The password just typed is held in memory for that step only. It is dropped when the change succeeds, when the person chooses "Sign out instead", and when the page is left, and it is never written to browser storage.
- The step's checks and refusals read as the full-screen form's do: matching passwords, the served length rule, a new password different from the temporary one, and the same sentences for a wrong current password and a length refusal.
- Everyone who reaches the posture another way keeps today's full-screen form: someone coming back later, signing in another way (single sign-on, a verification code), or with two-factor sign-in on. An expired password is not this step either.
- `LoginForm` calls `onSuccess` once the session has been read, and after a forced change once it has been made. A host that reacts to the session instead of `onSuccess` can follow the sign-in through the new `onSignInStepChange` prop and hold its own work until the form lets go. The console's sign-in page does this.
- `LoginFormLabels` gains the `forcedPasswordChange*` members, and `@object-ui/i18n` carries their `auth.login.*` keys in every language.
