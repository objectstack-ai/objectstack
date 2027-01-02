---
"@objectstack/plugin-approvals": patch
---

Clause-②: no
Metadata-protocol: none

fix(approvals): an approval history entry is titled by labels, in the reader's language

The record title of `sys_approval_action`, which heads each card of Setup's Approval History on a phone and an entry's own page, joined the stored action value and the step's machine name: `approve · dual_signoff`. It now names the action by its option label and the step by the label its author gave it, each in the reader's language where a translation exists. A row with no step label still shows the step's machine name.

The step's label and the platform's own notes on an entry are now also translated on a read that expands the request, which is how the console reads the list and the record page. Such a read served the stored text before.
