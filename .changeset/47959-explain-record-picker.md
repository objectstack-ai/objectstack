---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(setup): "Check if someone can access" lets you choose the record by its title

Clause-②: yes (widening)
Metadata-protocol: none

- Setup → Access Overview → "Check if someone can access" has a **Choose a record** button. It lists the records of the chosen object by their title, whatever field holds the title, and the box then shows the title of the chosen record. The list holds the records that the administrator can view. Whether the chosen person can reach the record is still what the answer says.
- A record ID can still be pasted, and the box now says that it takes a record ID. Before, a record's name typed there was answered with "Cannot view this record".
- While a typed ID has not been checked, the dialog asks for Enter in place of the earlier answer about the whole object.
- Choosing another object clears the record. Before, the ID of the old record was sent with the new object.
- `@object-ui/i18n` gains four keys under `setupAccess.accessOverview.explain` in the `setup-access` namespace, in every console language: `pickRecord`, `recordId`, `enterRecord` and `clearRecord`. The text of `record` there changed.
