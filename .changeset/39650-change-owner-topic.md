---
'@objectstack/core': patch
'@objectstack/service-messaging': patch
---

Clause-②: no
Metadata-protocol: none

The Change Owner notification topic (`record.owner_changed`) now reaches the template and preference topic pickers with its name and description as catalog keys in each of the 11 shipped languages, and with the payload members a template for it can use: `title`, `object` (the records' object API name) and `recordIds` (the ids handed over, comma-separated when rendered). `CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR` keys each text to the `messages` catalog, with the English entry as its fallback. The topic texts are shown in the reader's language only once the preference-options door passes the caller's locale (#39969); until then that door serves the English fallback.
