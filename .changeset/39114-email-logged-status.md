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
- A `logged` row keeps the transport's message id and has no `sent_at`, because nothing was sent.
- The `status` select of `sys_email` and `sys_identity_email` gains the option `logged (not delivered)`, translated in every shipped locale.
- A `logged` row is final for every reader in plugin-email: queue redelivery skips it, attachment content stored outside the row is reclaimed after the grace window, and the boot outbox sweep counts it apart from `sent` (`OutboxSweepResult.logged`, and its summary line says "logged only (not delivered)").

Rows written as `sent` by a log-only transport before this release keep reading `sent`.
