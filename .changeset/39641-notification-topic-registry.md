---
'@objectstack/service-messaging': patch
'@objectstack/core': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-approvals': patch
---

feat(service-messaging): each sending feature describes its notification topics, and the topic pickers show the name and when it fires

Clause-②: yes (widening)
Metadata-protocol: none

An administrator picking a notification topic, for a preference or a notification template, now sees a name and one sentence on when the topic fires, rather than a bare topic id.

- `@objectstack/service-messaging`: `MessagingService.registerNotificationTopics(descriptors)` registers the topics a feature sends: each descriptor carries the topic id, a `label` and a `description` (each an English `fallback`, with an optional catalog `key`), and optional `variables`. A malformed descriptor, or a topic another feature already registered, is refused with a `TypeError` and nothing from the call is kept. `GET /api/v1/messaging/preference-options` serves each registered topic with its `label`, `description` and `variables`, rendered in the caller's language where the catalog has an entry; topics that come only from flows or stored notifications carry none of the three. The registry is the door's only platform source: the fixed topic list the package kept (`PLATFORM_NOTIFICATION_TOPICS`, never exported) is deleted, and every topic it offered is now registered by the feature that sends it. The plugin registers the Slack link removal notice (`messaging.slack_link_removed`), the in-app message door's topic (`org.announcement`, now offered on a fresh boot) and core's Change Owner notice. The new types `NotificationTopicDescriptor`, `NotificationTopicText` and `NotificationTopicVariable` are exported.
- `@objectstack/core`: exports `CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR`, the Change Owner topic's name and description.
- `@objectstack/plugin-audit`: registers `collab.mention` and `collab.reply`.
- `@objectstack/plugin-security`: registers `security.access_upgrade` and `system.upgrade_impact`.
- `@objectstack/plugin-auth`: registers `auth.phone_otp` and `auth.phone_invite`.
- `@objectstack/plugin-approvals`: registers the fifteen topics the approval service sends, among them `approval.approved`, `approval.rejected` and `approval.abandoned`, which no topic picker offered before.

Each sender registers when the messaging service offers the member, and a refusal is logged at `warn` without stopping the boot. The notices themselves are sent exactly as before.
