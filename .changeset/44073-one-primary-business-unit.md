---
'@objectstack/plugin-sharing': patch
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
---

feat(plugin-sharing)!: a person has one primary business unit, and a unit that owns records is not deleted

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches business unit membership or the owning-unit column

**A person has at most one primary business unit in an organization.** `sys_business_unit_member.is_primary` defaulted to `true`, so the second unit a person was added to was stored as a second primary one, and `sys_user.primary_business_unit_id` took either.

- The first unit a person joins is the primary one, also when the create sends `false` (the create form sends an untouched checkbox that way). Later ones are not, unless the create says `true`.
- Turning it on for one membership turns it off on the person's others, in the same transaction.
- Turning it off, or deleting the primary membership, chooses no other one.

People who already have several primary units are not changed. The server logs how many there are when it starts, and `sys_user.primary_business_unit_id` takes the membership with the lowest id. Fix: turn on Primary Assignment on the right one.

**BREAKING** These writes succeeded before and are now refused:

- **One batch insert or filtered update that makes two memberships of one person primary** (400 `VALIDATION_FAILED` on `is_primary`). Fix: name one per person.
- **Adding or moving somebody into a business unit that is switched off** (400 `VALIDATION_FAILED` on `business_unit_id`). Fix: choose an active unit, or switch it on first. Members the unit already has can still be edited or removed.
- **A membership whose `effective_to` is before its `effective_from`** (400 `VALIDATION_FAILED` on `effective_to`), when a write changes either.
- **Deleting a business unit that records name in `owning_business_unit_id`** (409 `DELETE_RESTRICTED`, with the object and the count). The delete used to succeed and empty that column on every such record. Fix: switch the unit off (`active: false`), or give the records another owning unit first. A unit with members was already refused.

<!-- adr-0087: not-required (no-migration-prescription) no authored metadata key changes: every refusal answers a record write or a record delete, `is_primary` lost a default no app declares, and `owning_business_unit_id` is injected by the platform, so there is nothing in an app's source to rewrite. -->
