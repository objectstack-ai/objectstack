---
'@objectstack/lint': minor
---

fix(lint): accept a validation rule whose enclosing `conditional` already tests the record's own field for null

Clause-②: yes (widening)
Metadata-protocol: added

A `conditional` validation rule with `when: record.amount != null` and `then: record.amount < 1` was refused at `os validate`, `os build` and publish: the check asked for a null test inside `then` as well. The server only runs `then` when `when` is true, so `amount` is never empty there and the rule always worked. It is now accepted, and you no longer need to repeat the test.

This covers `then` under `!= null` or `!isBlank(...)`, `otherwise` under `== null`, tests joined with `&&`, and nested conditionals. Still refused, because the server can reach the comparison with an empty value: a `when` that tests another field, the other branch, a test joined with `||`, and `has(...)`, which is true for an empty field. A test of `record.amount` says nothing about `previous.amount`, or the reverse.

No change is needed in rules that repeat the test.
