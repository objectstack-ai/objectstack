---
'@objectstack/core': patch
'@objectstack/service-messaging': patch
---

Clause-②: no
Metadata-protocol: none

The Change Owner notification topic (`record.owner_changed`) now reaches the template and preference topic pickers with its name and description in each of the 11 shipped languages, and with the payload members a template for it can use: `title`, `object` (the records' object API name) and `recordIds` (the ids handed over, comma-separated when rendered). `CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR` keys each text to the `messages` catalog, with the English entry as its fallback.
