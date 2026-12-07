---
'@objectstack/service-messaging': patch
'@objectstack/core': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-approvals': patch
---

feat(service-messaging): each sending feature registers its notification topics, and the preference options door serves each one's name, when it fires and its variables

Clause-②: yes (widening)
Metadata-protocol: none

`GET /api/v1/messaging/preference-options` now serves, for each topic a sending feature registered, a `label`, a one-sentence `description` of when it fires and, where the sender declared them, its `variables`. The topic pickers in the Console still show the bare topic id: drawing the name and description is a later Console change (#39651). Which platform topics are offered now follows composition: a platform topic is offered only where the feature that sends it is composed and registers it, and four topics are newly offered on a fresh boot (`approval.approved`, `approval.rejected`, `approval.abandoned`, `org.announcement`). `GET /api/v1/messaging/me/preferences` lists each person's own notification preferences from the same topics, so a person's own list gains and loses the same topics by composition. A typed or stored topic value is still accepted everywhere: the list is a suggestion, not a closed set.

- `@objectstack/service-messaging`: `MessagingService.registerNotificationTopics(descriptors)` registers the topics a feature sends: each descriptor carries the topic id, a `label` and a `description` (each an English `fallback`, with an optional catalog `key`), and optional `variables`. A malformed descriptor, or a topic another feature already registered, is refused with a `TypeError` and nothing from the call is kept. `GET /api/v1/messaging/preference-options` serves each registered topic with its `label` and `description`, and its `variables` only when the descriptor declares them (absent means not declared yet, so the generic variables apply; `[]` means the sender declared none), rendered in the caller's language where the catalog has an entry; topics that come only from flows or stored notifications carry none of the three. No sender declares variables yet. The registry is the door's only platform source: the fixed topic list the package kept (`PLATFORM_NOTIFICATION_TOPICS`, never exported) is deleted, and every topic it offered is now registered by the feature that sends it. The plugin registers the Slack link removal notice (`messaging.slack_link_removed`), the in-app message door's topic (`org.announcement`, now offered on a fresh boot) and core's Change Owner notice. The new types `NotificationTopicDescriptor`, `NotificationTopicText` and `NotificationTopicVariable` are exported.
- `@objectstack/core`: exports `CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR`, the Change Owner topic's name and description.
- `@objectstack/plugin-audit`: registers `collab.mention` and `collab.reply`.
- `@objectstack/plugin-security`: registers `security.access_upgrade` and `system.upgrade_impact`.
- `@objectstack/plugin-auth`: registers `auth.phone_otp` and `auth.phone_invite`.
- `@objectstack/plugin-approvals`: registers the fifteen topics the approval service sends, among them `approval.approved`, `approval.rejected` and `approval.abandoned`, which no topic picker offered before.

Each sender registers when the messaging service offers the member. A refusal is logged at `warn` without stopping the boot, and the registry keeps nothing from the refused call: those topics are then not offered at all (one collision drops every topic of that sender's call) unless a flow names one or the organization has stored one. The notices themselves are sent exactly as before.
