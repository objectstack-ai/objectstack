---
'@objectstack/spec': patch
'@objectstack/plugin-email': patch
'@objectstack/platform-objects': patch
---

fix(email): a send through the log-only transport is recorded as `logged`, not `sent`

Clause-②: yes (widening)
Metadata-protocol: none

When the mail provider is "None (log only — no real delivery)", which is also what runs when no provider is configured, the mail service wrote the mail log row (`sys_email`, `sys_identity_email`) as `sent` and answered `status: 'sent'`, although no mail left the process. The row now reads `logged`, and `send()` / `sendTemplate()` answer `status: 'logged'`.

- `EmailDeliveryStatus` (`@objectstack/spec/contracts`) gains `'logged'`: final, not a delivery, not a failure. A caller that branches on `status === 'failed'` is unaffected; a caller that treats every non-`failed` answer as delivered should now also check for `'logged'`.
- `TransportSendResult` gains an optional `outcome?: 'logged'`. A transport that only records the message answers it; `LogTransport` does. A transport that answers nothing is unchanged and its sends read `sent`. The free-form `response` text is never read for this.
- `IEmailService.isConfigured()` is unchanged and still judges by the transport's class: only plugin-email's own `LogTransport` reads as not configured. A host-supplied transport that answers `outcome: 'logged'` has its rows recorded `logged`, but `isConfigured()` still answers `true` for it, so the messaging email channel, the invitation `link_only` answer and the sign-up refusals treat it as delivering.
- A `logged` row keeps the transport's message id and has no `sent_at`, because nothing was sent.
- The `status` select of `sys_email` and `sys_identity_email` gains the option `logged (not delivered)`. It is translated in every shipped locale for `sys_email`. The translation bundles carry no `sys_identity_email` entries at all, so there it shows the English label, as the rest of that object already does.
- Setup › Mail "Send test email" decides its "only logged" warning from the send's own `logged` answer rather than from the transport's class. The Setup › Email banner for the log transport, in all 11 locales, now says messages are recorded as logged (not delivered), not as sent. So do the missing-API-key boot error and `OS_EMAIL_API_KEY` in the environment-variable reference.
- A `logged` row is final for every reader in plugin-email: queue redelivery skips it (it carries its message id), attachment content stored outside the row is reclaimed after the grace window, and the boot outbox sweep counts it apart from `sent` (`OutboxSweepResult.logged`, and its summary line says "logged only (not delivered)").

Rows written as `sent` by a log-only transport before this release keep reading `sent`.
