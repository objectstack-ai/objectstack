---
'@objectstack/skills': patch
---

docs(skills): `objectstack-data` teaches the guard for a validation rule that reads through an optional reference

Clause-②: no
Metadata-protocol: none

A validation rule whose `condition` or `when` reads through a reference the object does not declare `required` (`record.invoice.amount`, `record.owner_id.name`) is refused at build and publish unless an enclosing `conditional` rule's `when` proves the reference set. `skills/objectstack-data/rules/validation.md` taught no read through a reference in a rule, so an agent following it wrote the refused shape. § Expression Syntax now says a read through a reference that is not `required` is refused, that a `!= null` test in the same predicate does not guard it, and names the two repairs: make the rule the `then` of a `conditional` whose `when` is `record.<reference> != null`, or make the reference `required: true`. The § Conditional Validation example is now that guard. The file stays at its size: the new lines are paid by wording trims elsewhere in it that drop no rule. Nothing in the platform changes.
