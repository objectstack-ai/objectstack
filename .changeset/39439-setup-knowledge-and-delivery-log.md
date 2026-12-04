---
'@objectstack/platform-objects': patch
'@objectstack/service-messaging': patch
'@objectstack/service-settings': patch
---

fix(setup): Setup → Knowledge says where the rest of a knowledge setup lives, Delivery Log shows who each notification went to, by which channel, and whether it was delivered, and the notification event list keeps its own Setup entry, Notification Events, served to organization administrators

Clause-②: yes (widening)
Metadata-protocol: none

The widening: a Setup entry, Notification Events, is served to callers who hold `setup.write` and were served no entry for that list before (organization administrators hold `setup.write` and not `manage_platform_settings`).

Who sees it: a platform administrator in Setup; an organization administrator sees Notification Events.

- **Setup → Knowledge** no longer calls itself the vector-store backend. It holds the indexing defaults, and its description now names the two other places a knowledge base is set up: the embedding provider, under AI Model Service → Embedder (a saved provider takes effect after a server restart), and the knowledge sources themselves, created in App Studio → AI. The sentence is in every shipped language, with each page named the way that language names it. It is plain text, not a link.
- **Setup → Notifications → Delivery Log** now opens the delivery list (`sys_notification_delivery`, new `recent` view) instead of the notification event list. Each row is one send: the recipient (the person, and the address it went to), the channel, the status (pending, in flight, success, dead, suppressed), the attempts, the last error, the topic and when it was queued, newest first. The entry keeps its name, its place and its gate (`manage_platform_settings`), and it is shown only where the messaging service is mounted. The event list (`sys_notification`) is no longer opened from this entry; the search alias "Notification Events" moves to the event list's own entry below.
- **Setup → Notifications → Notification Events** is a new entry, after Delivery Log, opening the notification event list (`sys_notification`, view `recent`), whose toolbar carries **Send In-App Message**. It is gated on `setup.write`, the capability that action and its door demand, so organization administrators, who hold `setup.write` and are deliberately withheld `manage_platform_settings`, now reach the action from the menu; before, the list's only Setup entry was gated on `manage_platform_settings`. Who reads the rows is still the object grant's call, and who may send is still judged by the door. The label is in every shipped language. The administrator guide now names this path for sending a message to the organization.
- The topic still shows as its key (for example `approval.requested`): the platform has no display names for notification topics.
