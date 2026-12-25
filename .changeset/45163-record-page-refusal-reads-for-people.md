---
"@object-ui/plugin-form": patch
"@object-ui/plugin-detail": patch
---

Clause-②: no
Metadata-protocol: none

A save that the server refuses on a record page now shows the sentence the server wrote for the person, in their language, as the New and Edit forms do for the same refusal. Before, the page showed the server's text for developers, for example `Field write denied: not permitted to edit [employee] on showcase_expense_report`. This holds after Edit, with body tables on the page and without, and for one field changed in place on the page or in the record's side preview. Reasons that the server names for a field or a line, and a refusal that carries no such sentence, read as before. (objectstack#45163)
