---
'@objectstack/service-messaging': patch
---

feat(service-messaging): preview a saved notification template against sample values, through the renderer a send uses

Clause-②: yes
Metadata-protocol: none

Who sees it: an administrator writing a notification template (Setup → Notification Templates). The preview pane on that form arrives separately; this release adds the server door it calls.

- **New route: `POST /api/v1/messaging/notification-templates/:id/preview`.** Body: `{ "payload": { … } }`, the sample values the template's placeholders read (optional; an empty payload when absent). It answers `{ subject, html }` for an `html` or `mjml` template and `{ subject, text }` for a `markdown` or `text` one: the subject and body the email channel would send for that template and payload. In an `html` body every value is HTML-escaped, as on a send; a placeholder the payload does not fill renders empty, as on a send.
- **Nothing is sent and nothing is written.** No mail, no notification, no delivery row, no mail-log row. It works with no mail provider configured.
- **Who may preview:** whoever may read the template. The template is read with your own access, so a member who cannot read notification templates is refused `403 PERMISSION_DENIED`, and a template in another organization answers `404 RECORD_NOT_FOUND`.
- **It previews a saved template only**, by its id; it never takes template text in the request. Save the template first, then preview it. An inactive template still previews.
- Refused with `400 VALIDATION_ERROR`: any query parameter, a body key other than `payload`, and a `payload` that is not a JSON object.
