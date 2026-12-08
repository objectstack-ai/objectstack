---
'@objectstack/plugin-auth': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(plugin-auth): a user import on a deployment that does not deliver mail hands out one-time passwords

Clause-②: yes (widening) — `@objectstack/plugin-auth` (published) `AuthManager` gains the public method `isEmailDeliveryLive()`; `@object-ui/i18n` (published) packs gain the four keys above. Nothing narrows.
Metadata-protocol: none

- `POST /admin/import-users` now judges whether a row can be reached by email by live delivery, the same answer sign-up, the served `emailDelivery` feature and the invitation outcome already use: the wired email service's own `isConfigured()`. Before, it asked only whether an email service object was wired, which is true on every default boot whose transport logs instead of sending. So under the `auto` policy a row with an email address was reported as invited by email and given no password, and nobody could sign in. It now gets a one-time password, shown once on the result screen. Under `invite`, the import is refused with `400 EMAIL_SERVICE_REQUIRED` where mail is not delivered (phone-only rows still go by SMS where SMS delivery is set up).
- `AuthManager.isEmailDeliveryLive()` is now public, so the import door is wired to it.
- The import wizard's result step lists, per created user, how that person signs in: email invitation, SMS invitation or one-time password, read from each row's `delivery`. New `@object-ui/i18n` keys, in every pack: `console.identityImport.deliveryTitle`, `console.identityImport.delivery.email`, `console.identityImport.delivery.sms`, `console.identityImport.delivery.temporary`.
