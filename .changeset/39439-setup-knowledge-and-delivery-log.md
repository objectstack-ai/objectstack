---
'@objectstack/platform-objects': patch
'@objectstack/service-messaging': patch
'@objectstack/service-settings': patch
---

fix(setup): Setup → Knowledge says where the rest of a knowledge setup lives, and Delivery Log shows who each notification went to, by which channel, and whether it was delivered

Clause-②: no
Metadata-protocol: none

Who sees it: a platform administrator in Setup.

- **Setup → Knowledge** no longer calls itself the vector-store backend. It holds the indexing defaults, and its description now names the two other places a knowledge base is set up: the embedding provider, under AI Model Service → Embedder (a saved provider takes effect after a server restart), and the knowledge sources themselves, created in App Studio → AI. The sentence is in every shipped language, with each page named the way that language names it. It is plain text, not a link.
- **Setup → Notifications → Delivery Log** now opens the delivery list (`sys_notification_delivery`, new `recent` view) instead of the notification event list. Each row is one send: the recipient (the person, and the address it went to), the channel, the status (pending, in flight, success, dead, suppressed), the attempts, the last error, the topic and when it was queued, newest first. The entry keeps its name, its place and its gate (`manage_platform_settings`), and it is shown only where the messaging service is mounted. The event list (`sys_notification`, with its Send In-App Message action) is no longer opened from this entry.
- The topic still shows as its key (for example `approval.requested`): the platform has no display names for notification topics.
