---
'@object-ui/fields': patch
---

fix: picking one more person no longer drops the people the field could not read

Clause-②: no
Metadata-protocol: none

- **A people field that holds somebody who was deleted, or whom the reader may not see:** picking another person adds one and removing a person takes one away, in the form and in the list cell. The unread person stays in the value. Before, the next pick dropped that person without a word.
- **When the people already picked could not be loaded:** the value keeps all of them. Before, the next pick replaced the whole list with the new person.
- **In the picker's tray:** such a person is shown as "Restricted record", or as "record unavailable" when the read failed, the same words the lookup field uses.
