---
"@objectstack/service-messaging": patch
---

fix(service-messaging): with several servers, a notification no longer arrives twice in the inbox when a batch takes long to send

Clause-②: no
Metadata-protocol: none

A server takes a batch of notifications for a limited time. When the batch took longer, another server took the rest and sent it too, and both wrote an inbox message.

- **One notification makes one inbox message for a person.** The message and its receipt are now written together, and the receipt's unique key lets one attempt through. An attempt that finds the message there ends as `success`, writes nothing, and leaves a notification that was read as read. On a driver without transactions the order is as before.
- **No send begins after its time has ended.** The notification dispatcher and the HTTP dispatcher leave the rest of such a batch to the next one. Email, Slack and the other channels stay at-least-once: a send already under way when the time ends can still be made twice.
- **A digest names its newest notification** in `notification_id`, where it named whichever row the store returned first.
