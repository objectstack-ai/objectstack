---
'@object-ui/fields': patch
'@objectstack/service-messaging': patch
---

Clause-②: no
Metadata-protocol: none

A notification template's `channel` field now declares the `notification-channel` widget, and on the template's record form that widget is a dropdown of the `templateChannels` the preference options door serves (`email`, `sms`): exactly the values the template's `channel_renders_template` rule accepts, with no `*` entry and no "Use typed value" row. The record form stamps its object on the channel widget, as it already did for the topic widget. A stored row naming another channel still shows that value, marked "not in the list". The field stays `text`, and the server's refusal and length bound are unchanged. Each list of the door's answer is now read on its own, so an answer without `templateChannels` gives only the template channel field the plain text box; the topic and preference channel pickers still list.
