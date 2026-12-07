---
'@objectstack/service-messaging': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

`GET /api/v1/messaging/preference-options` now answers a third list, `templateChannels`, beside `topics` and `channels`: the values a notification template's `channel` accepts, `email` and `sms`. It is read from the same list the template's `channel_renders_template` rule is built from, so the two cannot drift apart. Each entry has the shape of a `channels` entry (`value`, `wildcard: false`, `configured`), where `configured` says whether the deployment can send on that channel right now; it never holds `*`. Nothing else changes: the template's `channel` stays a text field with its 64-character bound, a template naming any other channel is still refused with `rule_violation` on `channel`, and a stored row naming another channel is read, listed and deleted as before. The Console does not offer this list yet; the channel dropdown on the template form is a later Console change.
