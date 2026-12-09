---
'@objectstack/spec': minor
'@objectstack/plugin-auth': patch
'@object-ui/auth': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(auth): `/auth/config` serves the password length rule, and the console password forms state and check it

Clause-②: yes (widening)
Metadata-protocol: added

Who sees it: anyone creating, setting, resetting or changing a password in the console on a deployment that changes `auth.password_min_length` or `auth.password_max_length`.

- **Served.** `GET /auth/config` now carries `emailPassword.minPasswordLength` and `emailPassword.maxPasswordLength`: the length range the sign-up, reset, set-password and change-password doors enforce (the two settings, otherwise the library defaults of 8 and 128). Both keys are new and optional on `EmailPasswordConfigPublicSchema`; a host that predates them serves neither.
- **Stated before submit.** With a served minimum, the reset, set-password, first-run setup and profile password forms show 「Use at least N characters.」 under the new-password field, and the sign-up form's placeholder names N. A deployment that raises the minimum to 12 shows 12, not 8.
- **Checked before submit.** A password shorter than the served minimum, or longer than the served maximum, is refused on the form with a sentence that names the bound, before any request. The server's own length refusal names no number: the form has already refused anything outside the rule it read, so the server refuses only when its rule changed after the page read it, and the page's number would be the old one.
- **No rule served.** A server that serves neither key keeps today's forms: the minimum of 8, no line under the field, no client-side maximum, and the server's refusal names no number.
- **For hosts of `RegisterForm`.** `passwordPlaceholder` and `passwordTooShortError` may carry a `{min}` hole (and `passwordTooLongError`, a new label, a `{max}` hole), filled with the served bound the way `socialButton` fills `{provider}`. The shipped packs' two sign-up labels now carry `{min}`. New `@object-ui/auth` exports: `readPasswordLengthRule`, `usePasswordLengthRule`, `passwordLengthProblem`, `servedPasswordLengthProblem`, `fillPasswordLengthRule`, `DEFAULT_MIN_PASSWORD_LENGTH`, `PasswordLengthRule`. `passwordDoorRefusalMessages` takes the rule as an optional second argument, for the check before submit; a server refusal is read without it.
