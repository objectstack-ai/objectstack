---
'@object-ui/app-shell': patch
---

Setup's sharing-rule form no longer lifts a rule's company limit unseen

Clause-②: no
Metadata-protocol: none

- A rule by position that is limited to the record's company keeps the limit when its **Recipient Type** is turned to another kind and back before saving. Until now the way back stored the rule without it, and with one company the form did not show that.
- Such a rule shows the **Only within the record's company** box also while the organization has one company.
