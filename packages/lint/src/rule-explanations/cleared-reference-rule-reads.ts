// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── A reference a delete clears, beside a rule that reads through a reference (`validate-cleared-reference-rule-reads.ts`) ──

export const CLEARED_REFERENCE_RULE_READS_EXPLANATION: RuleExplanation = {
  rule: 'cleared-reference-rule-reads',
  covers: 'why a rule can refuse the delete of a referenced record',
  paragraphs: [
    'Deleting a record clears the references to it whose `deleteBehavior` is `\'set_null\'`, which is what a ' +
      '`lookup` or `tree` field has when it declares none. The clear is an update of the record that holds the ' +
      'reference, so that object\'s validation rules run on it. They are given no related record there, because ' +
      'the person deleting may have no right to read one, and a rule\'s answer would tell them something about ' +
      'it. A rule that reads through a reference (`record.contract.status`) then cannot be evaluated. A rule ' +
      'with no answer refuses the write, so the delete is refused. The person deleting reads only that other ' +
      'records still depend on this one, and to contact their administrator; the rule, the reference and the ' +
      'repairs are in the `developerMessage` of the answer.',
    'The reference the rule reads through does not have to be the one that is cleared. An order whose rule ' +
      'reads `record.contract.account` refuses the delete of its opportunity too: that delete clears ' +
      '`opportunity`, and the rule still reads through `contract`.',
    'Reported: a reference that a delete clears, on an object with a `script`, `cross_field` or `conditional` ' +
      'rule that runs on update, has `severity: \'error\'` (the default), and can reach a read through a ' +
      'reference once the cleared one is empty. Rules and fields that another package\'s extension adds to the ' +
      'object count. There is one finding for each cleared reference, and it names the rules.',
    'Not reported: a rule guarded on the cleared reference being set, as the `then` of a `conditional` rule ' +
      'whose `when` is `record.opportunity != null`, or by another test that an empty reference fails; ' +
      'a rule guarded on the change of another field (`record.stage != previous.stage`), on a transition of one ' +
      '(`record.stage == \'won\' && previous.stage != \'won\'`) or on an insert (`previous == null`), because ' +
      'the clear changes the one reference on a record that exists. A guard on the change of the cleared ' +
      'reference itself holds nothing back, so that rule is reported. Nor does the rule count on `updated_at`, ' +
      '`updated_by` or a stored field with an `expression` to keep its value, because an update writes them. ' +
      'A transition is followed through `==`, `!=` and `in` with written values of one type; a guard that spells ' +
      'it another way (`isBlank(previous.stage) && !isBlank(record.stage)`) is reported, though the delete goes ' +
      'through. Not ' +
      'reported either: a read behind `has()` of the same path, or an optional read of the ' +
      'column (`record.contract.?status`), because neither ' +
      'faults on that update, where the rule is judged as if the value were missing; a reference with ' +
      '`deleteBehavior: \'cascade\'` or `\'restrict\'`; a required single reference, which already refuses the ' +
      'delete with a sentence of its own; a `master_detail`, and a `user` field that declares no ' +
      '`deleteBehavior`, which a delete does not clear; a rule that is switched off, does not run on update, or ' +
      'is a `warning` or `info`.',
    'Two repairs. Change `deleteBehavior` on the reference: `\'cascade\'` deletes the records that hold it with ' +
      'the record they reference, `\'restrict\'` refuses the delete while they exist, with a sentence that says ' +
      'so. Or guard the rule on the cleared reference being set. The guard is suggested only when the rule ' +
      'reads through the cleared reference itself: such a rule already refuses a record that leaves it empty. ' +
      'On a rule that reads through another reference, the guard would also stop judging every record that ' +
      'never had the cleared one.',
    'A guard on a list-valued reference does not help, because a delete removes one member and leaves the ' +
      'others. A platform column the object does not declare, such as `owner_id`, is cleared the same way when ' +
      'its user is deleted; it is not reported, because there is no `deleteBehavior` in your metadata to change. ' +
      'A reference to `sys_organization` counts like any other, except the column that scopes the record to its ' +
      'organization, which no delete clears. This rule cannot ask the engine which column that is, so it leaves ' +
      'out both names it can have, `organization_id` and the object\'s `tenancy.tenantField`; of an object that ' +
      'has both, it misses the other one. An `append-only` or `engine-owned` object keeps its references to an ' +
      'organization that is deleted, so those are not reported. ' +
      'A field\'s `requiredWhen` or `readonlyWhen` that reads through a reference is an error of its own.',
    'A warning, never an error: every other write works, and an app may never delete the referenced records. ' +
      'It runs on `os validate`, `os build` and `os lint`, and not when an object is saved in Studio.',
  ],
};
