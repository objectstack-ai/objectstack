---
"@object-ui/app-shell": patch
---

A metadata list no longer shows the items of the type that was open before. When another type was opened and its list could not be read, the former type's items stayed under the error, drawn and linked as items of the new type. They now leave before the new list is read. A pending question about switching an item off, and the message of a refused switch, leave with them, so a confirm can no longer be sent for the new type. Reading the same type again keeps its items, as before.

Clause-②: no
Metadata-protocol: none
