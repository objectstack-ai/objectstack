---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
---

feat(approvals): a refused restore row on the actions route names its cause (`restore_refused_cause`) and the refusing rule (`restore_refused_rule`)

Clause-②: yes (widening)
Metadata-protocol: none

`ApprovalActionRow` gains an optional `restore_refused_cause?: 'app' | 'unreadable' | 'kept_changing' | 'unguarded'`. On a refused `restore` row, `GET /approvals/requests/:id/actions` now serves why the write was refused: `app` when a rule or hook of the app refused it, otherwise the platform's own cause (the record could not be read, it kept changing, or a value could not be written safely). It is absent on every other kind and on a restore that was not refused.

Beside it, `ApprovalActionRow` gains an optional `restore_refused_rule?: string`: on a restore refused by the app, the name of the rule that refused the write, where the refusal names one. It is absent on every other row, on a platform cause, and on an app refusal that named no rule.

Before, the cause was only in the row's `comment`, a fixed English sentence, so a client could not tell it to a reader in their own language. The cause and the rule are read off that same sentence in the existing restore-row pass, with no added query. Neither names a field or a value, and every reader of the row is already served the sentence, so neither is narrowed to the reader. Nothing to migrate.
