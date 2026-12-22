---
'@objectstack/plugin-sharing': patch
---

fix(sharing): a sharing rule's grant ends when its holder stops being a recipient of the rule

Clause-②: yes
Metadata-protocol: none

The grants a sharing rule makes follow who the rule reaches:

- A `sys_member` write re-evaluates, for the user it names, the rules whose recipient is the position its `role` names, before the write returns. A user who still holds the position through an assignment keeps the grants.
- Switching a position off in the activation ledger withdraws the grants of the rules naming it, and of the rules naming a queue with that position among its members, before the switch returns; a withdrawal that fails, a queue or ledger read it needs included, fails the switch. Switching it on again queues the re-grant.
- A `sys_business_unit_member` update that carries only `organization_id` re-evaluates the rules that read the business-unit graph, as an update to its unit or its user does.
- Every boot checks the recipients of the rules a package declares, before the server listens, and withdraws the grants of recipients a rule does not reach. It reads no record the rules match.

A share a person gave by hand is never withdrawn by any of these.

`SharingRuleService` gains `withdrawDeclaredRuleGrantsFromRetiredRecipients(name)`, the boot check for one declared rule. `revokeRuleGrantsForRetiredRecipients` and `OwnershipQueueService.expandMembers` take an optional `onFailedLedgerRead: 'refuse'`, and `OwnershipQueueService.queuesNaming` an optional `onFailedRead: 'refuse'`: the call then rejects when that read fails. Omitted, each answers as it does without the option.

Nothing to migrate.
