---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

feat(fields): the notification topic picker shows each registered topic's label and description, and a notification template's form lists the chosen topic's variables

Clause-②: no
Metadata-protocol: none

Who sees it: administrators picking a topic on a notification preference or a notification template in the console.

- **Before:** the topic list showed bare topic ids, and the template form named only the generic variables in the subject and body help.
- **Now:** a topic a platform feature registered is listed by its label, with its id beside it and its one-line description under it, as the messaging service serves them. On a notification template's form, the chosen topic's variables are listed under the picker: the ones its sending feature declared, a line saying it sends none when it declared none, or the generic ones (`title`, `body`, `topic` and any `payload` key) for any other topic.
- Nothing stored changes; a typed topic the list does not hold is still stored as written.
