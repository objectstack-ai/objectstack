---
'@objectstack/skills': patch
---

docs(skills): the UI skill says a public form lists its fields and never names a field group

Clause-②: no
Metadata-protocol: none

`objectstack-ui` taught a section that names a field group (`{ group: 'contact_info' }`) for "a named or public form", and its public form example was written that way. Publishing refuses that section on a form anonymous visitors can open (`public-form-section-group`), so the skill now says it: the ladder of `sections` marks the group reference as refused on public forms, a public form is one of the cases that lists `fields`, and the example lists them. A named form that an action opens, and a page, may still name a group.
