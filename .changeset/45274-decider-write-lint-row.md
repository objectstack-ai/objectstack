---
'@objectstack/skills': patch
---

docs(skills): objectstack-data's lint rule table names `flow-decider-write-ungranted`

Clause-②: no
Metadata-protocol: none

`os validate` and `os lint` warn `flow-decider-write-ungranted` when a flow with an approval runs `runAs: 'user'` (the default) and one of its steps writes something the person it runs as may not write. The rule table in `skills/objectstack-data/references/lint-rules.md` carried the row for the action rule `action-caller-write-ungranted` and none for this one, so an agent that met the warning found no entry for it in the skill it reads.

The table now carries the row, directly under the action rule's: the rule id, its `warning` severity, and what it catches, which is a step writing an object or a field that the person it runs as may not write. Until the first approval that person is whoever made the record change that starts the flow; after an approval it is the approver who decided. The row gives the two remedies the warning's hint gives (set `runAs: 'system'` on the flow, or grant the right in a permission set those people hold), says that an `autolaunched` flow a person starts by a button is offered only the grant, and points to `os explain flow-decider-write-ungranted` for what the rule does not judge.

To pay toward the file's token ceiling, the note on `code` and title derivation under the table is shortened. It said three times that a `code` field satisfies `object/missing-name-field`, which that rule's row already states by listing `code`; it now says so once, by the rule's id in place of a label no row carried. What only the note holds stays: title derivation reads the list without `code`, which tier then derives the title, and the advice to set `nameField`. The cut covers part of the row; the ceiling rises by the measured remainder. Nothing in the platform changes.
