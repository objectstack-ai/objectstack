---
'@objectstack/plugin-auth': minor
'@objectstack/plugin-email': minor
'@objectstack/spec': patch
'@objectstack/metadata-core': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

feat(plugin-auth): the email-verification mail carries a 6-digit code beside the link

Clause-②: yes
Metadata-protocol: semantic

Who sees it: anyone who signs up, or asks for a new verification mail, on a deployment that requires email verification. The link keeps working as before; the code lets a person verify on a device other than the one that holds the mail.

- **The mail.** `auth.verify_email` now shows a 6-digit code below the button, with the same expiry as the link (one hour by default), in all four built-in locales. The template takes a new required variable, `verificationCode`, and an optional `expiresInMinutes`. A deployment that overrides `auth.verify_email` keeps its own copy, which shows no code until it adds `{{verificationCode}}`. A caller that sends the built-in `auth.verify_email` itself, without passing `verificationCode`, is now refused with `MISSING_VARIABLES`; pass the code, or send the link with a template of its own.
- **The verify page.** The Console's "check your inbox" page has a code field. It reads digits only (pasting `305 417` or `305-417` works) and sends the code on the sixth digit. A correct code verifies the address and signs the person in, landing where the link would have. A wrong, expired or exhausted code is said in the UI language and the field clears. The resend button waits 60 seconds after every send and shows the countdown.
- **The server.** `GET /api/v1/auth/verify-email?email=…&code=…` redeems a code. The code is a short alias of the link: a correct one is answered by the same verification door as the link, with every check the link gets (lockouts, two-factor, sign-in after verification). Only a keyed hash of the code is stored, compared in constant time. An address may check at most five codes in any hour; the fifth wrong one ends the code for that hour, and a spent allowance stays spent for up to two hours (with the default one-hour link expiry the code has expired by then; a longer expiry lets it be checked again, still at most five an hour). The count is kept per address in rows of its own, apart from the code: a resend never resets it, also when a check is in flight, and a link that expires sooner than an hour does not end it. A code past its expiry, a malformed code, or an address that holds no code takes no attempt. A correct code works once, also when two checks carrying it arrive together.
- **Rate limit.** Where better-auth's rate limiter is on (production by default), code requests to `/verify-email` are limited to 10 a minute per client address, counted before a code is read and apart from link clicks. Link clicks keep the limit they had, so many people behind one address can still use their links, and they never use up the codes' count. A deployment's own `rateLimit.customRules['/verify-email']` still wins, for codes and links alike, each counted on its own.
- **New error codes** (`@objectstack/plugin-auth` in the error-code ledger): `VERIFICATION_CODE_INVALID` (400; also for an address that holds no code, and for a malformed code), `VERIFICATION_CODE_EXPIRED` (400), `VERIFICATION_CODE_ATTEMPTS_EXHAUSTED` (429).
- **Email-change confirmations carry no code.** The mail that confirms a new address now uses its own template, `auth.confirm_email_change` (link only, four locales). Until now it used `auth.verify_email`, so a deployment that customised `auth.verify_email` for that mail as well should copy its customisation to `auth.confirm_email_change`.
