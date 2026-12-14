---
'@objectstack/skills': patch
---

docs(skills): objectstack-data's lint rule table names `action-caller-write-ungranted`

Clause-②: no
Metadata-protocol: none

`os validate` and `os lint` warn `action-caller-write-ungranted` when an action writes a record as its caller (a declarative `operation: 'update'` action, or a `type: 'flow'` action whose flow runs `runAs: 'user'`, the default) on an object where no permission set that can invoke the action grants the verb. The rule table in `skills/objectstack-data/references/lint-rules.md` had no row for it, so an agent that met the warning found no entry for it in the skill it reads.

The table now carries the row: the rule id, its `warning` severity, what it catches, the two remedies its hint gives (grant the verb, or perform the write elevated through a script action or a `runAs: 'system'` flow), and a pointer to `os explain action-caller-write-ungranted` for what the rule does not judge. To stay inside the file's token ceiling, the note on `code` and title derivation under the table is shortened: it no longer repeats the name-like list the table already carries, and drops its framing sentences. Nothing in the platform changes.
