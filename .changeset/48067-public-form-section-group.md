---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a public form whose section names a field group is refused, and the error lists the fields to write

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed #48110

<!-- adr-0087: registered public-form-section-group-refused -->

**BREAKING** `os validate`, `os lint`, `os build` and the publish of a form refuse a form that anonymous visitors can open when one of its sections names a field group (`group`) in place of its fields. The rule is `public-form-section-group`, and the publish answers `422 INVALID_METADATA`. Until now such a form passed every check, its section was served empty, and with a required field in the group nobody could submit it.

FROM `{ group: 'request' }` TO `{ label: 'Request', fields: ['company', 'message'] }`: list the fields in the section. The error names the form, the section and the group, and lists the group's fields that a visitor can fill in, ready to copy. Leave out those a stranger should not write.

- Only a form whose `sharing` has `enabled: true`, `allowAnonymous: true` and a `publicLink` is judged. A form that only signed-in people open may still name a group.
- A draft can still be saved. A form that is live stays as it is until its next publish.
- `@objectstack/lint` exports the rule id as `PUBLIC_FORM_SECTION_GROUP`.
- `@objectstack/spec`: the description of `group` on a form section says so, and the upgrade guide has the entry `public-form-section-group-refused`.
