---
'@object-ui/components': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-view': patch
'@object-ui/i18n': patch
---

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the operators of the console's filter panel; the package READMEs and `plugin-view.mdx` do and are updated here

The filter of a list offers "is empty" and "is not empty" only for a password or secret field, in both filter panels, on the phone and from "Filter by this column". A condition that compares the value of such a field, as "contains" does, made the list fail to load, because the server refuses it. "Is null" and "is not null", which the advanced panel offered too, did work; "is empty" and "is not empty" cover them. A condition already held with another operator keeps its chip and can be removed.

Every other editor that takes its operators from the shared filter builder (a dataset's filter, a sharing rule's criteria, a flow's condition rows) offers the same two on such a field, so that the offer is one everywhere; the server does not refuse the others in a sharing rule or a flow. What is stored keeps working. A dataset filter stored with a null check on such a field now opens in Source instead of as rows, and a flow condition stored with another operator, as "contains", opens as a formula.

A list whose own condition the server refuses, on a formula, password or secret field in an old address or a stored view, now names that condition by the field's label and says to remove it, in every language of the console (new message `list.loadErrorConditionRefusedMessage`), also where a board, a gallery or a calendar shows the field, or the field is hidden from the panel. Where the list also sorts, groups or bounds its records by the field, it says that the query was refused, without naming the condition. In neither case does it say any more that the object does not have the field, or offer a retry that could not help.

A list filtered through a related object of a disabled package names the lookup whose condition to remove, and no longer offers a retry.
