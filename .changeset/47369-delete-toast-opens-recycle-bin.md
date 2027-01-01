---
"@object-ui/core": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(console): the toast of a delete opens the recycle bin

Clause-②: yes
Metadata-protocol: none

A record deleted in a business app could be brought back only by the toast's Undo, which is gone after a few seconds, or from Setup, which nothing in the app pointed to. The toast of a record that went to the recycle bin now also carries a **Recycle bin** button, from a list and from a record's page. It opens the recycle bin on the object the record was deleted from.

The button is offered to a person who can open Setup and who manages the object's recycle bin (`manageRecycleBin`, which `modifyAllRecords` implies), because the page lists nothing for anyone else. A person who may only restore what they deleted themselves keeps Undo and sees no button.

For a host of the delete core: `recordDelete.run` and `recordDelete.successToast` in `@object-ui/core` take an optional `openRecycleBin`. Without it the toast is as before.
