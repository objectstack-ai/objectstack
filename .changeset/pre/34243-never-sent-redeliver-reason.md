---
'@objectstack/service-messaging': patch
'@objectstack/plugin-webhooks': patch
---

fix(webhooks): redelivering a parked webhook delivery no longer blames a signing secret the row was not parked for

Clause-②: no
Metadata-protocol: none

Who sees it: an operator who tries to redeliver a parked (`dead`, 0 attempts) webhook delivery.

- `POST /api/v1/webhooks/redeliver` on a parked row still answers `409 DELIVERY_NEVER_SENT`. Its message used to say the row was parked "because the signing secret it needed could not be resolved", which is false for a row parked because its stored webhook uses the retired method GET. It now quotes the reason recorded on the row and tells the operator to fix the cause that reason names. The code and status are unchanged.
- The error the webhook enqueuer logs when it cannot record a parked event now quotes the subscription's recorded park reason instead of always naming an unresolvable credential.
