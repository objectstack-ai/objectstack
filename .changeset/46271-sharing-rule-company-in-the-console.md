---
'@object-ui/app-shell': minor
'@object-ui/core': minor
'@object-ui/i18n': patch
'@objectstack/plugin-sharing': minor
---

feat(console): a sharing rule by position can be limited to the record's company in Setup

Clause-②: no
Metadata-protocol: none

Once the organization has a second company, the form of a sharing rule shows **Only within the record's company** beside a position. With it, each record goes only to the holders whose post covers the company the record belongs to. Choosing another recipient type takes the option off the rule.

The list of sharing rules says it after the recipient, and so do the list of the apps' rules and the summary of the Clone dialog.

The dialog that moves records to another company no longer says that nothing changes for everybody else: a default visibility of own company, and sharing rules and row rules that go by the company, use the new one too.
