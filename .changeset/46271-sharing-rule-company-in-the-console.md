---
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
'@objectstack/plugin-sharing': patch
---

feat(console): a sharing rule by position can be limited to the record's company in Setup

Clause-②: yes (widening)
Metadata-protocol: none

Once the organization has a second company, the form of a sharing rule shows **Only within the record's company** beside a position. With it, each record goes only to the holders whose post covers the company the record belongs to. Choosing another recipient type takes the option off the rule.

The list of sharing rules says it after the recipient, and so do the list of the apps' rules and the summary of the Clone dialog.

The dialog that moves records to another company says what follows the new company: access that is set to “Own company”, and the sharing rules and row rules that go by the company. Other access stays the same.
