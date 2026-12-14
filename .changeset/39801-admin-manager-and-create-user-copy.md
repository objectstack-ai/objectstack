---
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

fix(setup): manager and create-user copy speaks to admins, not in machine words

Clause-②: yes (widening)
Metadata-protocol: none

Admins setting up approvals by position met machine words in Setup. Four fixes:

- Set Manager, Remove Manager and the Manager field's help no longer say `own_and_reports`. They say what the reporting chain does: who approves the user's requests and which records managers can see. All eleven locales changed; the zh-CN manager help also uses full-width punctuation now.
- Create User's result dialog shows the granted permission set by its label. The create-user answer gains `permissionSetLabel`: the set's label from the metadata registry, or its name when there is no label or no reader. `permissionSet` (the name) is still answered.
- The record picker's screen-reader title suffix "(multiple selection)" is translated, with a key in every console locale.
- The zh-Hans form-dialog fallback description uses full-width punctuation.

Nothing to migrate.
