---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): the question before a recall says that the record may go back to its earlier values

Clause-②: no
Metadata-protocol: none

Recalling an approval request puts the record back to the values it had before the save that started the approval, unless the approval step switches that off (`restorePriorValues: false`) or a field was changed since. The question a person reads before recalling only said that the record is unlocked. It now also says "The record may go back to the values it had before the request.", in every language the plugin ships. The description of the same action for AI clients says it with the same words. What a recall does is unchanged.
