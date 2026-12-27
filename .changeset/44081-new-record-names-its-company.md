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

**A new record names the company it belongs to, and an object can say which related record gives it.** BREAKING for an app that declares its own field named `owning_company_id`.

**A new system column.** The platform adds `owning_company_id`, a lookup to business units, to every object whose records have a user owner, beside `owning_business_unit_id`, which is unchanged: nothing writes it, and a field or a value of yours in it stays as it is. An existing database gets the column empty.

**What a create stores.** On such an object, a create now writes a business unit of kind Company into `owning_company_id`. The first answer wins: the company the write names; the first lookup in the object's `owningCompany.inheritFrom` that is filled and whose record has a company; for a master-detail detail that declares no list, the company of its master; the nearest company above the owner's primary business unit (the acting person's, where the record has no owner); else empty. The top unit of a group with companies below it is never used. The value is read once, at create: changing the owner, the master or the source document later leaves it. No permission reads it, so nobody's access changes. Records that already exist are not filled. What a flow, a hook or a seed creates is described in this release's note on system creates.

**New key.** `owningCompany: { inheritFrom: ['sales_order', 'contract'] }` on an object: single-value lookups of that object, asked in order. An object extension adds lookups of its own at a place in the list: `owningCompany: { inheritFrom: [{ field: 'quote', before: 'contract' }] }`. `os explain object` lists it.

**Refused.** A create or a system update that names a unit which is not a company, or the top unit of a group, answers `400 VALIDATION_FAILED` on `owning_company_id`. A unit is looked up inside the organization of the write only, so another organization's unit answers as one that does not exist; a write with no organization is asked only about units that have none. An update that sends the value the record already holds is not refused.

**BREAKING, FROM → TO, the field.** An app's own field named `owning_company_id`, on an object whose records have a user owner or in an object extension, is refused at `defineStack`, `os build`, `os validate`, on save and at registration.

- FROM `fields: { owning_company_id: { type: 'lookup', reference: 'sys_business_unit' } }`
- TO `fields: { selling_company: { type: 'lookup', reference: 'sys_business_unit' } }`, with its data copied across

One-line fix: rename the field, and once the data is copied empty the old column: `owning_company_id` is the platform's from then on, and the platform does not check values that were stored before. Where the field said which company a record belongs to, delete it and let the platform write it. An object with `ownership: 'business_unit'`, `'org'` or `'none'`, or an external object, may keep its field.

**BREAKING, public forms.** A field named `owning_company_id` that such an object keeps is no longer offered on a public form: the anonymous form leaves the name out on every object, as it does `owner_id` and `owning_business_unit_id`. The form does not show the field, a value sent for it is not stored, and the form does not ask for it where it is required. Nothing refuses this at build. One-line fix: rename the field if a visitor has to fill it in.

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered owning-company-column-reserved -->
