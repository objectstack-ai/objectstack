---
'@objectstack/lint': patch
---

fix(lint): the flow readonly, placeholder and credential warnings and the retired permission key warning name things by the label the admin typed, falling back to the API name

Clause-②: no
Metadata-protocol: none

Four more save warnings now name what they are about by its stored label, as the other flow and save warnings already do. The warning for a flow writing a field with a "Read-only when" condition names the flow, the field and the object by their labels. The flow placeholder warnings name the flow and the object by their labels, and the relationship field a placeholder reads through by its label. The warning for a credential written into a flow names the flow by its label and the node by its label. The warning for a permission set still writing a retired key names the permission set and the object by their labels.

A flow, node, object, field or permission set with no label, a blank label or a label that is not a plain string (an inline locale map) is still named by its API name (a node by its id), and so is an object the app being checked does not define. A placeholder field the object does not declare keeps the name the warning asks the admin to check, an injected system field keeps the name the warning asks the admin to add, the placeholder is shown as written, and the retired key keeps its name.

Rule ids, `message`, `hint`, `where`, the `os explain` entries and `os validate` output keep the API names, and the sentence wording is unchanged. Nothing to change in metadata.
