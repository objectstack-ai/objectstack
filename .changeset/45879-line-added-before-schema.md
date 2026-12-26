---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a line added in its full form before the line object's schema is read still gets its fixed defaults

Clause-②: no
Metadata-protocol: none

In a master-detail form whose lines are entered in their full form, a line added in the first moment, before the schema of the line object had arrived, never got the object's fixed defaults. For a field the person may not set, the line and the total then missed the value the server stores. The defaults are now put on the line when its form is applied.
