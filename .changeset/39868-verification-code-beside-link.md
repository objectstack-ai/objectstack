---
'@objectstack/plugin-auth': patch
'@objectstack/plugin-email': patch
'@objectstack/spec': patch
'@objectstack/metadata-core': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

feat(plugin-auth): the email-verification mail carries a 6-digit code beside the link

Clause-②: yes
Metadata-protocol: none

Who sees it: anyone who signs up, or asks for a new verification mail, on a deployment that requires email verification. The link keeps working as before; the code lets a person verify on a device other than the one that holds the mail.

- **The mail.** `auth.verify_email` now shows a 6-digit code below the button, with the same expiry as the link (one hour by default), in all four built-in locales. The template takes a new required variable, `verificationCode`, and an optional `expiresInMinutes`. A deployment that overrides `auth.verify_email` keeps its own copy, which shows no code until it adds `{{verificationCode}}`.
- **The verify page.** The Console's "check your inbox" page has a code field. It reads digits only (pasting `305 417` or `305-417` works) and sends the code on the sixth digit. A correct code verifies the address and signs the person in, landing where the link would have. A wrong, expired or exhausted code is said in the UI language and the field clears. The resend button waits 60 seconds after every send and shows the countdown.
- **The server.** `GET /api/v1/auth/verify-email?email=…&code=…` redeems a code. The code is a short alias of the link: a correct one is answered by the same verification door as the link, with every check the link gets (lockouts, two-factor, sign-in after verification). Only a keyed hash of the code is stored, compared in constant time. Five wrong codes end the code; the count carries across resends for an hour from the first wrong code, so a resend buys no new guesses. A correct code works once.
- **Rate limit.** Where better-auth's rate limiter is on (production by default), `/verify-email` takes at most 10 requests a minute per client address, link clicks and codes together, counted before a code is read. A deployment's own `rateLimit.customRules['/verify-email']` still wins.
- **New error codes** (`@objectstack/plugin-auth` in the error-code ledger): `VERIFICATION_CODE_INVALID` (400; also for an address that holds no code, and for a malformed code), `VERIFICATION_CODE_EXPIRED` (400), `VERIFICATION_CODE_ATTEMPTS_EXHAUSTED` (429).
- **Email-change confirmations carry no code.** The mail that confirms a new address now uses its own template, `auth.confirm_email_change` (link only, four locales). Until now it used `auth.verify_email`, so a deployment that customised `auth.verify_email` for that mail as well should copy its customisation to `auth.confirm_email_change`.
