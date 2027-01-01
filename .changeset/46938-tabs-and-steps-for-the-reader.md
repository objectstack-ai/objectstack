---
'@object-ui/plugin-form': patch
---

A tabbed form and a wizard no longer show an empty tab or step for a section whose every field the person may not see.

- The step numbers, "Step 1 of 2" and the last step's Create button follow the steps that are left. A tab that names a field group follows the same rule.
- A section its author left without fields stays. A wrong field or group name stays visible to people with Setup or Studio access.
- When every section is closed to the person, the form shows its buttons only, as a form with plain sections does.

Clause-②: no
Metadata-protocol: none
