---
'@object-ui/auth': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(auth): the forced password change, the invitation accept form and the phone-OTP reset state and check the served password length

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: a user on a deployment whose `/auth/config` serves `emailPassword.minPasswordLength` (and optionally `maxPasswordLength`) who changes a forced or expired password, joins through an invitation link, or resets a password with an SMS code. A server that serves no rule draws these three forms exactly as before.

- **Forced and expired password change** (the full-screen remediation overlay). Under the new password field: "Use at least N characters." A password outside a served bound is refused before any request, with the same sentence the other console password forms use. A server length refusal (`PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG`) now shows a translated sentence instead of the server's English text.
- **Invitation accept** (one-step join). The same hint under the password field and the same check before submit; a server length refusal shows the translated sentence.
- **Phone-OTP reset.** `@object-ui/auth`'s `ForgotPasswordForm` takes three new optional labels, `newPasswordRuleHint`, `newPasswordTooShortError` and `newPasswordTooLongError`, each with a `{min}` or `{max}` hole the form fills with the served number. Unset, they default to the English sentences. The form states the served minimum under the new password field and refuses a password outside a served bound before the reset request. Both console hosts pass the translated `auth.passwordRule.*` sentences.
- **After a server length refusal** the rule the form read is stale, so on these three forms and on the reset, set-password and profile password forms the hint and the check before submit name no number from then on, the same as when no rule is served.
