---
'@object-ui/components': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-view': patch
'@object-ui/i18n': patch
---

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the operators of the console's filter panel; the package READMEs and `plugin-view.mdx` do and are updated here

The filter of a list offers "is empty" and "is not empty" only for a password or secret field, in both filter panels, on the phone and from "Filter by this column". The other conditions made the list fail to load, because the server compares the value of such a field with nothing. A condition already held with another operator keeps its chip and can be removed. Every other editor that takes its operators from the shared filter builder (a dataset's filter, a sharing rule's criteria, a flow's condition rows) offers the same two on such a field.

A list whose own condition the server refuses, on a formula, password or secret field in an old address or a stored view, now names that condition and says to remove it, in every language of the console (new message `list.loadErrorConditionRefusedMessage`). It said that the object does not have the field, and offered a retry that could not help.

A list filtered through a related object of a disabled package names the lookup whose condition to remove, and no longer offers a retry.
