---
'@objectstack/plugin-sharing': patch
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/components': patch
'@object-ui/core': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
'@object-ui/cli': patch
---

Setup's sharing-rule form can share each record with the business unit the record names (ADR-0172 D6, D7)

Clause-②: yes (widening)
Metadata-protocol: none

- **Recipient Type** is one list in two groups. The second, "Whoever each record names", holds **User on the record** (called "Field" until now, stored as before) and two new choices, **Business unit on the record** and **Business unit on the record and subordinates**. They store `recipient_type: 'field'` with `recipient_expand_as: 'business_unit'` or `'unit_and_subordinates'`.
- With one of the two chosen, **Which field on the record** lists the fields the server accepts, and the form says what the rule will do once it is saved. An object without such a field gets the server's sentence and cannot be saved. Where the database cannot serve such a rule, the choices are absent and the server's sentence says why.
- Changing the recipient type clears the recipient, and the settings the new type cannot have.
- The rule list, a rule's page and the share detail name the kind, the field by its label, and a unit that stands for those below it. The **By Object** view of the rules gains the Recipient column.
- Clone of an app's rule and Duplicate of a rule keep how far the rule reaches.
- Studio's object settings link to Setup's sharing rules for whoever may open Setup.
- `GET /api/v1/sharing/shareable-objects` also answers `recordUnits` and, per object, `unitFields` or `unitFieldsMissing`. The keys it had are unchanged.
- `@object-ui/core`: a registered field widget may give `captionFor(record)`, the label and help a record form shows for the field where they follow the record's other values.
- `@object-ui/i18n`: Traditional Chinese texts call a business unit 業務單位, as the platform's own labels do.
