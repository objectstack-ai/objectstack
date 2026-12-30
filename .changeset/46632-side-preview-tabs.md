---
'@object-ui/components': patch
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
---

Three small faults of a record in the Console

Clause-②: no
Metadata-protocol: none

- While an approval waits for you, a list's side preview shows the record's name again: Approve and Reject take a line of their own under it, and the star no longer lies under the "Awaiting your approval" tag.
- A related tab with a very long name is cut where the tab row ends instead of running under "More". The whole name is its tooltip, and the open tab's menu says it.
- An object whose field groups place a list of an object the person may not read no longer asks the server for that object by name, which answered 404 on every page of the object.
