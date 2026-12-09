---
'@object-ui/auth': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(console): on a deployment that sends no mail, the verify-email page no longer says a mail was sent, and the forgot-password page tells the administrator how to reset their own password

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone signing up, signing in or resetting a password on a deployment with no mail transport (the server reports `features.emailDelivery: false` on `/auth/config`).

- **Verify-email page.** Before: it offered "Send verification email" and answered "Verification email sent!" although nothing left the server, and the sign-up arrival said a link and a code had been sent. Now: it reads `features.emailDelivery` the way the forgot-password page does. With no delivery it says this deployment sends no mail and that an administrator has to create or admit the account; it offers no send and no code field, only the way back to sign-in. A server that sends no `emailDelivery` key, or a config read that fails, keeps the page as it was.
- **Forgot-password page.** The no-mail screen keeps its line about asking an administrator, and adds one for the administrator, who has no one to ask: run `objectstack user set-password` with your email address on the computer that runs the system.
- **`ForgotPasswordForm` labels.** Two new optional labels, `noDeliveryAdminHint` and `noDeliveryAdminCommand`, carry that line; both have English defaults.
- **Language packs.** New keys `auth.forgotPassword.noDeliveryAdminHint`, `auth.forgotPassword.noDeliveryAdminCommand`, `auth.verifyEmail.noDeliveryTitle` and `auth.verifyEmail.noDeliveryDescription`, in every shipped locale.
