---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing)!: a sharing rule's grants are re-evaluated when a membership role, a position switch or a business-unit member's organization changes, and each boot checks a declared rule's recipients

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export is removed and no stored row changes shape; what narrows is the answer to one write, a position's switch in the activation ledger, whose refused request has no rewritten form: the same request is repeated -->

**BREAKING** accept-set narrowing of the position switch. Switching a position off or on in the activation ledger is now refused when a withdrawal it owes fails, or when a read that withdrawal rests on (the rules, the queues or the ledger) fails. An administrator sees the switch answer an error naming what failed. Outside a transaction the switch itself stays recorded; repeat it once the cause is gone, and it withdraws what is left. No other write is refused by this change.

A sharing rule's grants follow who the rule reaches at these moments:

- **A `sys_member` write** re-evaluates, for the user it names, the rules whose recipient is a position its `role` names, before the write returns. `role` is read as the comma-separated list it is, here and wherever a rule expands a position: a member stored as `admin,member` holds `admin` and `member`. A tier matches as it is stored, so a rule naming `admin` reaches it and one naming `org_admin` does not. The same reading applies to the exported `TeamGraphService.expandRoleUsers` and `expandPrincipal('role', …)`, and to whether a user is a member of a queue that lists the position. A user who still holds the position through another tier or an assignment keeps the grants.
- **A position switched off** in the activation ledger withdraws the grants of the rules naming it, and of the rules naming a queue with that position among its members, before the switch returns. Switching it on again queues the re-grant. The queued pass grants nothing when it cannot read the ledger.
- **A `sys_business_unit_member` update** that carries only `organization_id` re-evaluates the rules that read the business-unit graph, as an update to its unit or its user does.
- **Every boot** checks the recipients of the rules a package declares, before the server listens, and withdraws the grants of recipients a rule does not reach. It reads no record the rules match.

A share a person gave by hand is never withdrawn by any of these.

The passes that re-evaluate rules read every rule, and every grant of a record, whatever their number. `listRules`, an administrator's list, keeps its bound of 1,000.

**Cost of the boot check.** One grouped read of a rule's grants, then reads that grow with the holders, 500 at a time, and not with organizations: on SQLite, with 10,000 organizations and 20,000 holders, 122 reads and about 1.3 s, and about 18 s for a boot that has grants to withdraw in every one of them. A rule naming a queue is expanded once per organization that has holders, because each organization may author its own queue under the name: about 10 s in the same 10,000 organizations. A `field` or `user` rule costs the two reads that resolve its declaration.

`SharingRuleService` gains `withdrawDeclaredRuleGrantsFromRetiredRecipients(name, { shouldStop })`, the boot check for one declared rule, and `listEveryRule({ object, activeOnly, recipientType, recipientIds }, context)`, `listRules` without its bound. The exported `BuTreeRecomputeRuleService` type, and the rule service `bindQueueRecipientRecompute` and `recomputeQueueRecipientRules` take, now ask for `listEveryRule` in place of `listRules`: pass a `SharingRuleService`, or add the method to your own implementation. `evaluateRule`, `revokeRuleGrantsForRetiredRecipients` and `OwnershipQueueService.expandMembers` take an optional `onFailedLedgerRead: 'refuse'`, and `OwnershipQueueService.queuesNaming` an optional `onFailedRead: 'refuse'`: the call then rejects when that read fails. Omitted, each answers as it does without the option.
