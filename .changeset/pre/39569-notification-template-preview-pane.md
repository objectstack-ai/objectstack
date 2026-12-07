---
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@objectstack/service-messaging': patch
---

feat(fields, service-messaging): a notification template's record page previews the saved template as it would be sent

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator opening a notification template under Setup → Notification Templates.

- **Under the body, a Preview pane shows the saved subject and body as the messaging service renders them for a send.** The server's preview route renders them with the same function the email and SMS channels use. Nothing is sent and nothing is written.
- **Each placeholder in the saved subject and body gets a sample-value input** (`{{ amount }}` and `{{ payload.amount }}` share one input; `{{ topic }}` is filled from the template's own topic). Typing sends nothing; **Preview with these values** renders again with what was typed.
- **The pane refreshes when the template is saved**, not while you type in the edit form. A refusal (no access to the template, a template that no longer exists) is shown as its own text and code.
- An `html` or `mjml` template shows the rendered HTML through the console's sanitizer; a `markdown` or `text` template shows the plain text the channels send.
- The edit form is unchanged: the body keeps its markdown editor. The pane is the body's read face on the record page, declared on `sys_notification_template.body` as `widget: 'notification-template-preview'`. A list cell of the body draws the body alone.
- The pane's words are translated in every console language (`fields.notificationTemplatePreview.*`).
