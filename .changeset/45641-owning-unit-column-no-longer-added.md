---
"@objectstack/spec": minor
"@objectstack/metadata-core": minor
"@objectstack/objectql": minor
"@objectstack/metadata-protocol": patch
"@objectstack/driver-sql": patch
"@objectstack/plugin-auth": patch
"@objectstack/lint": patch
"@objectstack/cli": patch
"@objectstack/platform-objects": patch
---

**The platform no longer adds `owning_business_unit_id` to any object.** BREAKING for an app that reads, filters or writes that column without declaring it.

17.0.0 to 19.0.0 added the hidden, read-only column to every object whose records have a user or a business unit as owner, and nothing in the platform ever wrote it. The department of a record follows its owner; the company it belongs to is `owning_company_id` (ADR-0117). Where another entry of this release lists `owning_business_unit_id` among the columns the platform adds, it is no longer one of them.

**What changes on an object that does not declare the field.**

- The column is gone from the served metadata, API answers, exports and import templates.
- A query that names it answers 400 `INVALID_FIELD`. A create or an update that sends it is refused as an unknown field; before, the value was dropped and reported.
- `os validate`, `os build`, `defineSeed` and the save door report a reference to it as an unknown field.
- A new database gets no such column. **In an existing one the column stays with its values.** Schema sync does not report it or drop it, `os migrate apply` leaves it, and a runtime pinned to an artifact starts as before. To remove an empty one, drop it by SQL.

**BREAKING, FROM → TO.**

- FROM a stack that uses `owning_business_unit_id` and does not declare it
- TO `fields: { owning_business_unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Business Unit' } }` on each object whose records your app gives a unit, or no reference at all

One-line fix: declare the field where your app writes values into it, and delete the reference everywhere else. The field you declare takes over the old column with its values. It is an ordinary field of your app: writable, shown on forms, indexed as a reference, taken as an authored link when a roll-up looks for its parent, and cleared from a record when its unit is deleted unless it says `deleteBehavior: 'restrict'`. A public form still leaves the name out. Write the declaration by hand: a copy of the platform's old definition is dropped when the object is saved in Studio.

The value `ownership: 'business_unit'` is retired in the same release (`object-ownership-business-unit-retired`). No permission of the platform read the column, so it opens and closes nothing on its own.

**A row rule of yours that names the column stops granting.** A permission set's row-level rule that reads `owning_business_unit_id` on an object that does not declare it is dropped as a rule on an unknown field. It fails closed: where it was the only rule that applied, those people read and write no records there. Nobody gains any. `os validate` and `os build` report the rule as an error, `rls-predicate-unknown-field`; a running server may say nothing in its log. A sharing rule whose criteria name the column matches no record there, and what it had shared of a record is withdrawn when that record is saved. The fix is the same for both: declare the field on the object.

**For plugin code.**

- Removed: `OWNING_BUSINESS_UNIT_FIELD_DEF` (`@objectstack/spec/data`, `@objectstack/metadata-core`, `@objectstack/objectql`), the `owningBusinessUnit` flag of `resolveInjectedSystemColumns`, and the member `'owning_business_unit_id'` of the type `InjectedSystemColumnName`. Fix: delete the use; there is no column to describe.
- Added: `PLATFORM_SYSTEM_FIELD_NAMES` (`@objectstack/spec/system`), the names of the columns the platform manages: `SystemFieldName` without `OWNING_BUSINESS_UNIT_ID`. Use it where code asks whether a field is the platform's. `SystemFieldName` keeps the name.
- Added: `isWithdrawnOwningBusinessUnitColumn` (`@objectstack/spec/data`), which recognises the old definition on a document an earlier version served.

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #46180

<!-- adr-0087: registered owning-business-unit-column-no-longer-added -->
