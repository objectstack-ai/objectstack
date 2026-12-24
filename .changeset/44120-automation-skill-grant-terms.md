---
'@objectstack/skills': patch
---

docs(skills): the automation skill says a flow's permission-set grant needs an end date and a reason

Clause-②: no
Metadata-protocol: none

`objectstack-automation` § Failure routing & `runAs` tells an author to grant a permission set from a `runAs: 'user'` flow, and did not say what the row must carry. The server refuses a permission set given to a person without a future `valid_until` and a `reason` (`400 VALIDATION_FAILED`), so a flow written from the skill failed at its `create_record` node. The bullet now says a permission set needs a future `valid_until` and a `reason`. A position needs neither, and the bullet does not ask it of one.

`objectstack-data` § Assigning a permission set to a user already states the rule for the row; this is the same rule where a flow writes that row.

Two eval cases follow. The automation case that grants a permission set when a contractor is onboarded now expects both fields on the row, and names a computed end (`daysFromNow(365)` in a CEL envelope) as one way to write it. The UI case that turns a "Make Approver" button into a flow now expects the flow's grant to carry them.

`SKILL.md` has the byte count it had, so its token count does not change. Nothing an author can write changes.
