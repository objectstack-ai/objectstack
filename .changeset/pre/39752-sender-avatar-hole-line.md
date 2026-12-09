---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

feat(notification templates): the template form names `{{ sender_avatar }}`, the picture of the person who acted, under every topic

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an administrator writing a notification template in Setup.

- **Before:** a notification email could already show the sender's picture through `{{ sender_avatar }}`, but nothing on the template form said the hole exists, so an administrator had to know its name.
- **Now:** under the chosen topic's values, one more line names `{{ sender_avatar }}` and says where it is filled: in an HTML email, with the picture of the person who acted; empty anywhere else, when no one acted or their picture does not fit, and for a recipient who may not see it. No topic's own list changes. The line is translated in every shipped language.
