---
'@objectstack/plugin-auth': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(plugin-auth)!: a user import on a deployment that does not deliver mail hands out one-time passwords

Clause-②: yes (narrowing) — narrowing: on a deployment whose email service does not deliver, `POST /admin/import-users` with `passwordPolicy: 'invite'` refuses its email rows `EMAIL_SERVICE_REQUIRED` (the whole request `400` when SMS delivery is not set up either) where it answered `200` and created accounts nobody could sign in to; widening: `@objectstack/plugin-auth` (published) `AuthManager` gains the public method `isEmailDeliveryLive()`, and `@object-ui/i18n` (published) packs gain the four keys below.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed, and nothing stored is rewritten: what moved is the runtime answer of one REST door on a deployment that does not deliver mail. A caller that relied on `invite` there switches to `auto` or `temporary`, or wires a mail transport that delivers; that fix is in the refusal's message. -->

**BREAKING**: FROM — on a deployment whose email service is wired but does not deliver (the default boot's logging transport, or any service whose `isConfigured()` answers false), `POST /api/v1/auth/admin/import-users` with `passwordPolicy: 'invite'` answered `200`, reported email rows as invited, sent nothing, and left accounts no one could sign in to. TO — with no SMS delivery set up either, the same request is refused up front with `400 EMAIL_SERVICE_REQUIRED`, before any row is written; with SMS delivery set up, each email row fails per row with `EMAIL_SERVICE_REQUIRED` and phone-only rows still go by SMS. Fix: use `passwordPolicy: 'auto'` (email rows get a one-time password shown once) or `'temporary'`, or wire a mail transport that delivers. It ships `patch` because no metadata an author writes changes (`Metadata-protocol: none`). A deployment whose mail delivers is unchanged.

- `POST /admin/import-users` now judges whether a row can be reached by email by live delivery, the same answer sign-up, the served `emailDelivery` feature and the invitation outcome already use: the wired email service's own `isConfigured()`. Before, it asked only whether an email service object was wired, which is true on every default boot whose transport logs instead of sending. So under the `auto` policy a row with an email address was reported as invited by email and given no password, and nobody could sign in. It now gets a one-time password, shown once on the result screen. Under `invite`, the import is refused with `400 EMAIL_SERVICE_REQUIRED` where mail is not delivered (phone-only rows still go by SMS where SMS delivery is set up).
- `AuthManager.isEmailDeliveryLive()` is now public, so the import door is wired to it.
- The import wizard's result step lists, per created user, how that person signs in: email invitation, SMS invitation or one-time password, read from each row's `delivery`. New `@object-ui/i18n` keys, in every pack: `console.identityImport.deliveryTitle`, `console.identityImport.delivery.email`, `console.identityImport.delivery.sms`, `console.identityImport.delivery.temporary`.
