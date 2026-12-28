---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/lint': minor
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-sharing': patch
'@objectstack/verify': patch
'@objectstack/cli': patch
'@objectstack/driver-mongodb': patch
'@object-ui/types': patch
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
---

feat(spec)!: `unique: 'company'`, one holder per company of the organization

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #46240 (`skills/objectstack-data/rules/indexing.md`). `content/docs/data-modeling/indexing.mdx` carries the rules.

Two companies of one organization may each have an invoice `INV-0001`, and one company may not have two. A field and a declared index take the new scope beside `'organization'` and `'global'`:

```ts
invoice_no: Field.text({ label: 'Invoice number', unique: 'company' }),
indexes: [{ fields: ['fiscal_year', 'voucher_no'], unique: 'company' }],
```

- **The company is the one the record names** in `owning_company_id`. Records without a company share one group per organization, so an organization that keeps no companies sees what `'organization'` gives it. A refused save answers `409 UNIQUE_VIOLATION`, as today.
- **The object must have a company on its records**: `ownership: 'user'` (the default), stored by the platform. Anywhere else the declaration is refused at parse, by `os validate` and by `os lint` (`unique/company-without-company`), and the message names the field or the index. It is never read as another scope. An object extension is judged against the object it extends; where that object has no company, the unique is not built and an `error` line says that it is not enforced.
- **Such a value does not name one record.** A reference cell of an import does not try the field. An import or a batch `upsert` whose whole match key is unique inside a company only is refused with a `400`: matched by the number alone, one company's file could rewrite another company's record. In an import, add `owning_company_id` to the key and to each row.
- **A restore from the recycle bin**, the duplicate report of `os migrate duplicates`, `os generate`, `os verify` and the "save and new" of a form read the new scope.
- **MongoDB does not support the scope yet**: the index is written but has not run on a real server. An object that declares it is not served there: the start names it and its fields in an error line, and every read and write of it answers `400 VALIDATION_ERROR` with the same sentence. The rest of the app runs. An extension that adds the scope to another package's object takes that object out of service too, and disabling the extension's package does not bring it back: uninstall it and restart the server, or change its scope. Declare `'organization'`, or keep these objects in a SQL database.

**BREAKING** a business unit can no longer be created with the id `__none__`, in any letter case and with or without spaces around it: a seed, an import, a flow, a plugin and the API get `400 VALIDATION_FAILED` on `id`. That word stands for "no company" in the new keys. FROM `{ id: '__none__' }` TO any other id, or no id. A create that sets no id, and a unit already stored, are unchanged.

New exports of `@objectstack/spec/data`: `isCompanyUnique`, `companyUniqueWithoutCompany`, `CompanyUniqueWithoutCompany`. `UniqueScope` and the declared index's `unique` gain a member, so a `switch` that lists every scope needs a third arm. Code that reads "declared unique, and not global" as "one holder per organization" (`isUniqueDeclared` and not `isGlobalUnique`) now also meets `'company'`: ask `isCompanyUnique` first.

Every existing declaration means and builds what it did before.

<!-- adr-0087: registered business-unit-id-none-reserved -->
