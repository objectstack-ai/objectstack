---
'@objectstack/service-messaging': patch
'@object-ui/app-shell': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Account › Notification settings names each topic by its registered label instead of its key, and an unconfigured channel's switches can no longer be flipped.

- `GET /api/v1/messaging/me/preferences` now answers each topic a sending feature registered with its `label` and `description`, in the caller's language by the rule the preference options door applies: the request's `Accept-Language`, else the organization's `localization.locale` setting. A topic no feature registered, and the `*` (all topics) row, carry neither member.
- The Notification Settings page shows that label on each topic row with the description beneath it, and names each switch by it. A topic with no registered label still shows its key, and a development build warns once per key so the missing registration is found.
- A channel the deployment cannot send on yet keeps its "not configured" note, and every switch in its column is now disabled and described by that note. Before, those switches looked live and wrote preference rows for a channel that delivers nothing.
- The channel column headers still show the channel id; translating them is separate work.
