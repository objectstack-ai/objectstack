---
'@objectstack/service-messaging': patch
---

Clause-②: no
Metadata-protocol: none

The Slack link removal notification topic (`messaging.slack_link_removed`) now reaches the template and preference topic pickers with its name and description in each of the messaging package's 11 languages, and with the payload members a template for it can use: `title` and `body`.
