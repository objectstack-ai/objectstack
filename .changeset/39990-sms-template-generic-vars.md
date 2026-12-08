---
'@objectstack/plugin-auth': patch
'@object-ui/fields': patch
---

fix(notification templates): the template form no longer promises `{{ title }}` and `{{ body }}` on topics that do not send them, and the auth SMS texts fill `{{ topic }}`

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator writing a notification template in Setup, in particular an SMS template for the phone verification code (`auth.phone_otp`) or the phone invitation (`auth.phone_invite`).

- **Before:** under every topic that lists its own values, the template form added "Every template can also use `{{ title }}` `{{ body }}` `{{ topic }}`". The two auth SMS topics are not sent as notifications, so all three rendered empty there, and an SMS went out with blanks where the administrator expected text.
- **Now:** that line names `{{ topic }}` only, which every sender fills, and the auth SMS texts now fill it with the topic they are sent under. `{{ title }}` and `{{ body }}` (a notification's own title and text) appear only where the topic lists them among its own values, as the notification topics of approvals, collaboration, security reports and Slack already do. The list shown for a topic that declares nothing is unchanged.
