---
'@object-ui/app-shell': patch
---

fix(app-shell): the connector connections and credentials pages name the person who connected or changed something

Clause-②: no
Metadata-protocol: none

Under Setup, the connector connections page says who connected a service and the connector credentials page says who last changed a credential. Both printed the stored user id. They now show that user's name.

When the name cannot be shown (the user was deleted, or the reader may not see them), and while it is still being read, the line gives only the date, in the words the pages already use for a row that records nobody. The id is never shown.
