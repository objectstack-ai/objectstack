---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

fix(studio): the sharing rule page reads in the author's language

Clause-②: yes (widening)
Metadata-protocol: none

`sharing_rule` now has a declared form (`sharingRuleForm`, in `METADATA_FORM_REGISTRY`). Studio drew the page from the JSON Schema, so its help and several of its labels were English in every language.

- The sections, labels, help texts and choices are named in all eleven languages, in the words Setup's own sharing rule form uses.
- "Business unit reach" is drawn for a recipient that is a field on the record, and "Only within the record's company" for a position. Those are the recipients that take them.
- The object is picked from a list.

A rule is stored and enforced as before, and organizations still write their own rules in Setup.
