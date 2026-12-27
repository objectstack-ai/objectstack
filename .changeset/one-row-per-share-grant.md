---
'@objectstack/plugin-sharing': patch
'@objectstack/objectql': patch
---

fix(plugin-sharing): one share grant is one `sys_record_share` row, and revoking it ends the access it gave

Clause-②: yes
Metadata-protocol: none

A grant is identified by its object, record, recipient and source, and for a grant a sharing rule made, by the rule. A grant a person made and the grants rules made to the same recipient stay separate rows.

- **Granting** the same access again, also at the same moment from two requests, leaves one row at the level asked for last.
- **Revoking** a grant a person made ends the access it gave.
- **A sharing rule's passes** keep one row per grant, and withdraw every row of a grant the rule no longer owes.
- **Every boot** reduces a person's grant stored as more than one row to one, at the widest level stored, and writes one log line naming the records. It is one grouped read when there is nothing to reduce.

`sys_record_share` gains `grant_key`, a server-only column with a unique index. The sharing service writes it, no caller can, and no read answers it. The schema sync adds both at the next boot. A row stored before the upgrade has no key, and none is needed: nothing has to be migrated.

`@objectstack/objectql` exports `runInSavepoint(engine, write)`: it runs a write in a savepoint of the transaction that is open, so that a statement the database refuses there leaves the transaction usable. What the write sets off and waits for, its blocking hooks included, runs in the savepoint; an `async` after-hook runs after the commit, and a write routed to another datasource stays on that datasource. A rollback to the savepoint undoes every statement the transaction ran since it opened, also one that ran beside the write, so a caller awaits this one write and starts nothing else in the transaction meanwhile. Work queued for the commit is kept, and runs when the outer transaction commits. With no transaction open the write runs as it is. A grant is inserted this way.

Two additions to this release's note on when a sharing rule's grants are re-evaluated:

- `sys_member.role` read as a comma-separated list also applies to the exported `TeamGraphService.expandRoleUsers` and `expandPrincipal('role', …)`, and to whether a user is a member of a queue that lists the position.
- The exported `BuTreeRecomputeRuleService` type, and the rule service that `bindQueueRecipientRecompute` and `recomputeQueueRecipientRules` take, ask for `listEveryRule` in place of `listRules`. `SharingRuleService` has it; your own implementation has to add it.
