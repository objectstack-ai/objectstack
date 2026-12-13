---
'@objectstack/spec': patch
'@objectstack/plugin-webhooks': patch
'@objectstack/service-messaging': patch
'@objectstack/runtime': patch
---

feat(webhooks): send a test delivery from a webhook's record in Setup

Clause-②: yes
Metadata-protocol: none

A webhook record in Setup now has a **Send Test** button. It sends one test delivery to the webhook's URL and tells the operator how it went: delivered with the receiver's status, not delivered with the reason (for example `EGRESS_REFUSED`), or still sending.

The test is not a hand-built request. It goes through `POST /api/v1/webhooks/test` (body `{ webhookId }`), which enqueues one delivery on the same HTTP outbox every event uses, so the egress guard, the HMAC signature, the webhook's custom headers, its timeout and the retry schedule all apply, and the attempt is a `sys_http_delivery` row of that webhook. Its body is synthetic (`type: "webhook.test"`, `test: true`, `recordId: null`), never a real record, and it carries `X-Objectstack-Event: webhook.test`; the delivery's Event column shows it as **Test send**.

The door admits the same caller as redeliver: signed in, allowed to edit `sys_webhook`, and only for a webhook of the caller's active organization. A webhook that cannot send (stored with `GET`, or whose signing secret or headers cannot be read back) is refused `409 RESOURCE_CONFLICT` and nothing is sent. A hosted kernel serves the same path through the dispatcher's new `/webhooks/test` domain, forwarded to the optional `IWebhookService.handleTest` member; with no member it answers `501 NOT_IMPLEMENTED`.
