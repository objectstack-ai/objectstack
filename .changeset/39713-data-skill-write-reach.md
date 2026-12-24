---
'@objectstack/skills': patch
'@objectstack/scenarios': patch
---

docs(skills): the data skill's first permission example shows whose rows an edit grant reaches

Clause-②: no
Metadata-protocol: none

An app built from a business description could give a position every create and edit grant it needs and still refuse its saves: on a `private` or `public_read` object `allowEdit` reaches only the rows the person owns, so an organization-wide buyer could not change an order someone else entered, nor that order's lines. `skills/objectstack-data/rules/security.md` now shows both grants in its first example and states the reach beside them: `writeScope: 'org'` with `allowEdit` for others' rows, plus `readScope: 'org'` on a `private` object, on the master for a `controlled_by_parent` detail, never for a position kept to its own or its team's rows. `SKILL.md` § Access depth now names the sharing models each scope works on. The self-check after writing the sets asks whose rows each write is for, and a new eval case covers it.

Three scenario cards now tell the builder a write they already graded: the partner user adds contacts (`crm_account_with_contacts`), the accounts receivable clerk records payments (`order_to_cash`), the asset administrator updates checkouts (`asset_lifecycle`). No expectation changed.
