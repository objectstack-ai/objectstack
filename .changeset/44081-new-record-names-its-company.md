---
"@objectstack/spec": minor
"@objectstack/objectql": minor
"@objectstack/cli": patch
"@objectstack/core": patch
"@objectstack/metadata-core": patch
"@objectstack/plugin-security": patch
"@objectstack/lint": patch
"@objectstack/platform-objects": patch
---

**A new record names the company it belongs to, and an object can say which related record gives it.** BREAKING for an app that declares its own field named `owning_business_unit_id`, and for a seed, a flow or a plugin that stores a unit which is not a company in that column.

**What a create stores.** On an object whose records have a user owner, a person's, an API caller's and an action's create now writes a business unit of kind Company into `owning_business_unit_id`. The first answer wins: the company the write names; the first lookup in the object's `owningBusinessUnit.inheritFrom` that is filled and whose record has a company; for a master-detail detail that declares no list, the company of its master; the nearest company above the owner's primary business unit (the acting person's, where the record has no owner); else empty. The top unit of a group with companies below it is never used. The value is read once, at create: changing the owner, the master or the source document later leaves it. No permission reads it, so nobody's access changes. Records that already exist are not filled, and other system writes store what they send.

**New key.** `owningBusinessUnit: { inheritFrom: ['sales_order', 'contract'] }` on an object: single-value lookups of that object, asked in order. An object extension adds lookups of its own at a place in the list: `owningBusinessUnit: { inheritFrom: [{ field: 'quote', before: 'contract' }] }`. `os explain object` lists it.

**Refused.** A create or a system update that names a unit which is not a company, or the top unit of a group, answers `400 VALIDATION_FAILED` on `owning_business_unit_id`. A unit is looked up inside the organization of the write only, so another organization's unit answers as one that does not exist; a write with no organization is asked only about units that have none. An update that sends the value the record already holds is not refused.

**BREAKING, FROM → TO, the field.** An app's own field named `owning_business_unit_id`, on an object whose records have a user owner or in an object extension, is refused at `defineStack`, `os build`, `os validate`, on save and at registration.

- FROM `fields: { owning_business_unit_id: { type: 'lookup', reference: 'sys_business_unit' } }`
- TO `fields: { responsible_unit: { type: 'lookup', reference: 'sys_business_unit' } }`, with its data copied across

One-line fix: rename the field. Where it said which company a record belongs to, delete it and let the platform write it. An object with `ownership: 'business_unit'`, `'org'` or `'none'` may keep its field.

**BREAKING, FROM → TO, the stored value.** A system write (a seed, a flow, a plugin) could store any business unit in the column of a record that has a user owner. A department, a division, the top unit of a group with companies below it, or a unit of another organization is now refused when the write runs, with the `400` above. `os build` and `os validate` do not find it, because a unit's kind is data. A seed that sends the value its record already holds passes; the same seed is refused where that record does not exist yet, for example in an empty database.

- FROM `{ name: 'Order 1', owning_business_unit_id: 'east_sales' }`, where East sales is a department
- TO `{ name: 'Order 1', owning_business_unit_id: 'east' }`, the company it belongs to

One-line fix: store a unit of kind Company, or leave the column out.

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered owning-company-column-reserved -->
