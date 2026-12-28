---
'@objectstack/service-messaging': patch
---

fix(messaging): Notification settings names the notifications an app's flows send, instead of printing their topic keys

Clause-②: no
Metadata-protocol: none

A topic that only an app's flows send was listed by its key (`account_approved`) on the account's Notification settings page and in the topic picker of a notification preference, because nothing told the list what the topic is called. Its name is now the `label` of the email template the flow's `notify` step names, in the reader's language. No metadata key is added: an app whose steps name templates is named as it is.

- **Which template.** The one the delivery renders: the name is resolved from the flow's own package, so two packages that ship a template of one name never lend each other a label.
- **Several templates under one topic.** The topic is named by all of them, joined by ` / ` in a fixed order.
- **No name.** A topic keeps its key when a step that sends it has an inline `title`, or names a template that cannot be resolved. Topics the platform registers keep their own name and description.
- **Steps inside a `loop`, `parallel` or `try_catch` region** are now listed too. Their topics used to appear only after a first notification was sent.

`GET /api/v1/messaging/preference-options` and `GET /api/v1/messaging/me/preferences` both serve the name as the topic's `label`, with no `description`.
