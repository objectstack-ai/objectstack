---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): one share grant is one `sys_record_share` row, and revoking it ends the access it gave

Clause-②: yes
Metadata-protocol: none

A grant is identified by its object, record, recipient and source, and for a grant a sharing rule made, by the rule. A grant a person made and the grants rules made to the same recipient stay separate rows.

- **Granting** the same access again, also at the same moment from two requests, leaves one row at the level asked for last.
- **Revoking** a grant a person made withdraws every row stored for it.
- **A sharing rule's passes** keep one row per grant, and withdraw every row of a grant the rule no longer owes.
- **Every boot** reduces a person's grant stored as more than one row to one, at the widest level stored, and writes one log line naming the records. It is one grouped read when there is nothing to reduce.

`sys_record_share` gains `grant_key`, a server-only column with a unique index. The sharing service writes it, no caller can, and no read answers it. The schema sync adds both at the next boot. A row stored before the upgrade has no key, and none is needed: nothing has to be migrated.

The exported `SharingEngine` type gains an optional `transaction`, the engine's own method: a grant made inside an open transaction is inserted in a savepoint of it. An engine without it needs no change.

Two additions to this release's note on when a sharing rule's grants are re-evaluated:

- `sys_member.role` read as a comma-separated list also applies to the exported `TeamGraphService.expandRoleUsers` and `expandPrincipal('role', …)`, and to whether a user is a member of a queue that lists the position.
- The exported `BuTreeRecomputeRuleService` type, and the rule service that `bindQueueRecipientRecompute` and `recomputeQueueRecipientRules` take, ask for `listEveryRule` in place of `listRules`. `SharingRuleService` has it; your own implementation has to add it.
