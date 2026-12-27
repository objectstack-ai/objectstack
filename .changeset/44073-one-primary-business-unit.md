---
'@objectstack/plugin-sharing': patch
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
---

feat(plugin-sharing)!: a person has one primary business unit, and a unit that owns records is not deleted

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — the administrator guide teaches these rules, `content/docs/permissions/administrator-guide.mdx`; no published skill teaches business unit membership or the owning-unit column

**A person has at most one primary business unit in an organization.** `sys_business_unit_member.is_primary` defaulted to `true`, so the second unit a person was added to was stored as a second primary one, and `sys_user.primary_business_unit_id` took either.

- The first unit a person joins there is the primary one, also when the create sends `false` (the create form sends an untouched checkbox that way). Later ones are not, unless the create says `true`.
- A primary membership that has ended gives the flag up to the next membership created for the person, and is switched off in the same transaction. One that has not begun yet keeps the flag, and a new membership that has itself ended takes it from none. In a batch, a row that says `true` keeps it.
- Turning it on for one membership turns it off on the person's others, in the same transaction.
- Turning it off, or deleting the primary membership, chooses no other one, so a person can have none.
- The rule and `sys_user.primary_business_unit_id` go by the membership as stored, whatever an app hook makes of the answer of the write.
- "In the same transaction" holds where the default datasource has one. Where its driver declares none, or the membership table is on another datasource, the two memberships are two writes: a failure between them answers an error and leaves two primary memberships.
- Every create of a membership now runs in a transaction where there is one. Inside it the engine refuses a hook's write to an object on another datasource, except to a system ledger such as the audit log, which it writes outside the transaction. So a code-registered hook on `sys_business_unit_member` that makes a refused write now makes the create fail, whether or not it names the flag.
- No lock is taken, so two writes at the same moment can both store a primary membership for one person: two that each name a unit primary, or two creates that name none, for a person who has no primary membership or whose primary one has ended. The next write that names one of them settles it.

The memberships of people who already have several primary units are not changed. The server logs how many people that is when it starts, and `sys_user.primary_business_unit_id` takes the unit of the primary membership with the lowest id, among those within their dates. **For such a person that column can move to another unit on the first start after the upgrade**: before, it held the last membership the start read. Fix: turn on Primary Assignment on the right one.

**BREAKING** These writes succeeded before and are now refused:

- **One batch insert or filtered update that makes two memberships of one person primary** (400 `VALIDATION_FAILED` on `is_primary`). Fix: name one per person.
- **Adding or moving somebody into a business unit that is switched off** (400 `VALIDATION_FAILED` on `business_unit_id`). Fix: choose an active unit, or switch it on first. The door reads in the caller's scope first: a unit that the request names and the writer cannot read answers `reference_not_found`. A system write (a seed, an HR sync, a flow that runs as the system) is judged the same way, on the units that read returns: every unit when it runs for no organization, or where organizations are not walled off from each other. Where they are, a system write that is not a flow's, that runs for one organization and names a unit outside it, is stored, not judged. Members the unit already has can still be edited or removed.
- **Handing a membership to another person when the writer cannot read its business unit** (400 `VALIDATION_FAILED` on `business_unit_id`, field code `reference_not_found`). Fix: have somebody who can read the unit hand the membership over, or name a unit the writer can read.
- **A membership whose `effective_to` is before its `effective_from`** (400 `VALIDATION_FAILED` on `effective_to`), when a write changes either.
- **Deleting a business unit that records name in `owning_business_unit_id`** (409 `DELETE_RESTRICTED`, naming the object, and the count only to a caller who can read those records). The delete used to succeed and empty that column on every such record. Fix: switch the unit off (`active: false`). A unit with members was already refused.

<!-- adr-0087: not-required (no-migration-prescription) no authored metadata key changes: every refusal answers a record write or a record delete, `is_primary` lost a default no app declares, and `owning_business_unit_id` is injected by the platform, so there is nothing in an app's source to rewrite. -->
