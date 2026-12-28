---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/service-analytics': patch
'@objectstack/plugin-security': patch
---

feat(spec): a second fixed-read leaf, for grant rows that name a business unit (ADR-0170 D3)

Clause-②: yes (widening)
Metadata-protocol: added

Groundwork: nothing writes the leaf yet, so nobody's access changes, and there is nothing to migrate.

- `@objectstack/spec/data` exports `UnitSharedRecordIds`: an engine-internal filter value that means "the ids of the records of an object that a sharing rule granted to one of these business units". It takes the object, the person the units were read for, the row type (`business_unit` or `unit_and_subordinates`), the organization the rows carry (`null` where there are no organizations), the unit ids and, on the write form, the access levels. It reads only the `sys_record_share` rows a rule wrote (`source = 'rule'`). Like `SharedRecordIds`, no request and no metadata can spell it.
- `DriverCapabilities.fixedReadLeaves` accepts the name `UnitSharedRecordIds` beside `SharedRecordIds`. No driver lists it yet, and the engine refuses the leaf for a driver that does not (`INTERNAL_ERROR` / 500) before the driver is asked.
- The engine admits the leaf only for the request's own user or the user it acts for, in the positions and on the operations `SharedRecordIds` is admitted in.
- The analytics SQL compiler compiles its read form to the subquery it describes, and the permission explainer resolves it at the record. Both refuse the write form and a misplaced leaf.

For a driver author: `FixedReadLeaf`, `FixedReadLeafName` and `FixedReadLeafBrand` are now unions of two. A driver that compiles a leaf from `fixedInnerReadOf` needs no new code, only its own tests before it lists the name; `FIXED_READ_LEAF_CASE_SETS` holds the cases.
