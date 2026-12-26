---
'@objectstack/lint': patch
---

feat(lint): warn when a delete that clears a reference will be refused by a validation rule that reads through a reference

Clause-②: yes (widening)
Metadata-protocol: none

A new advisory, `cleared-reference-rule-reads`. Deleting a record clears the `set_null` references to it with an update of the records that hold them, and that update gives their validation rules no related record. A rule that reads through a reference (`record.contract.status`) then cannot be evaluated, and the delete is refused. Until now the person deleting was the first to hear of it.

- **What it reports.** A reference that a delete clears (a `lookup` or `tree` with `deleteBehavior: 'set_null'`, which is their default, or a `user` field that declares it), on an object with an error rule that runs on update and can reach a read through any reference once that one is empty. One finding for each cleared reference; it names the reference, the rules and what they read. Fields and rules added by another package's extension count.
- **Not reported.** A rule guarded on the cleared reference being set, on the change of another field (`record.stage != previous.stage`), on a transition of one (`record.stage == 'won' && previous.stage != 'won'`) or on an insert (`previous == null`), a read behind `has()`, a reference with `deleteBehavior: 'cascade'` or `'restrict'`, a required single reference, a `master_detail`, the column that scopes the record to its organization, and a rule that is switched off, does not run on update, or is a `warning` or `info`.
- **Severity.** A warning, on `os validate`, `os build` and `os lint`; it does not run when an object is saved in Studio. `os validate --strict` and `os lint --strict` fail on a warning, so a stack with such a pair, which passed them before, now fails them until the author changes `deleteBehavior` or guards the rule.

`os explain cleared-reference-rule-reads` gives the reasoning and the repairs. The package entry exports the rule as `validateClearedReferenceRuleReads`, its rule id as `CLEARED_REFERENCE_RULE_READS` and the finding type as `ClearedReferenceRuleReadsFinding`.
