---
'@objectstack/core': patch
'@objectstack/plugin-email': patch
'@objectstack/plugin-auth': patch
'@objectstack/service-settings': patch
'@objectstack/spec': patch
---

fix(email): mail errors, log hints and help name the live mail settings page, Setup → Notifications → Email Channel

Clause-②: no
Metadata-protocol: none

The mail settings page left the retired settings hub for the Notifications group, but the text that sends an administrator there still said "Settings → Mail". Each place now names `Setup → Notifications → Email Channel`, with the field the fix needs as the page labels it:

- `@objectstack/plugin-email`: the boot and settings-reload log lines for a missing SMTP host (`→ Host`) or API key (`→ API key`), the unsupported-provider fix (`→ Provider`), the sender-address fix (`→ From email`), the outbox drain and boot-sweep failure lines and the queue-delivery warning (`→ "Durable queue delivery"`), and the `SmtpTransport` and `makeTransport` host refusals. The log line for a failed settings-namespace listing names `Setup → Company Settings → Branding`.
- `@objectstack/plugin-auth`: the refusal of a verification-email resend on a deployment with no mail delivery.
- `@objectstack/service-settings`: the "Send test email" refusal of a stored provider this server cannot deliver through.
- `@objectstack/core`: the caller-mail bound's refusal of a caller-chosen `from` on a deployment with no configured sender (`→ From email`). Message text only: the bound's check is unchanged.
- `@objectstack/spec`: the doc comments of `IEmailService` (the configured sender) and `EmailServiceConfigSchema.queueDelivery`. Nothing an author writes, and no generated artifact, changes.

The environment-variables page names the same mail path, and its Branding and AI Model Service references now carry their groups. Only the wording changes: no message's code, status or trigger moves.
