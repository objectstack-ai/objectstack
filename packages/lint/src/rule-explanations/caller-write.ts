// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Actions that write as the caller (`validate-caller-write-ungranted.ts`) ──

export const ACTION_CALLER_WRITE_UNGRANTED_EXPLANATION: RuleExplanation = {
  rule: 'action-caller-write-ungranted',
  covers: 'who counts as an invoker, and which writes are judged',
  paragraphs: [
    'Two action shapes write a record under the invoking user\'s own identity, never elevated: the ' +
      'declarative `operation: \'update\'` action, which updates the current record as the caller, and a ' +
      '`type: \'flow\'` action whose target flow runs `runAs: \'user\'` (the default), whose ' +
      '`create_record`, `update_record` and `delete_record` nodes run as the user who pressed the button. ' +
      'The action and the permission sets are each valid on their own, so nothing refuses the pair; at run ' +
      'time every invoker whose sets withhold the verb is refused permission-denied, which an author testing ' +
      'as an administrator never sees.',
    'The invokers are the permission sets that can call the action. When the action declares ' +
      '`requiredPermissions` (a flow action also inherits its flow\'s own list), they are the sets whose ' +
      '`systemPermissions` name every capability; otherwise they are the sets that grant read on the ' +
      'action\'s object (every set, for an action bound to no object). The rule warns when no invoker grants ' +
      'the verb (`allowCreate`, `allowEdit` or `allowDelete`, folded with `modifyAllRecords` through the ' +
      'stack\'s access matrix) on the written object; a set\'s `\'*\'` entry counts where it has no entry for ' +
      'the object. `allowDeleteOwn` does not count as a grant of delete: it admits the invoker who owns ' +
      'the record and refuses every other, and the warning then says so.',
    'Each set is judged on its own. A user holding two sets has both, so a design that keeps the capability ' +
      'on one set and the grant on another, always assigned together, reads as ungranted here: grant the ' +
      'verb on the set that holds the capability, or accept the warning.',
    'Two remedies clear it. Grant the verb to a set the invokers hold, when they may make that change ' +
      'themselves. Or perform the write elevated, when the button is meant to do what its users may not do ' +
      'by direct edit: a script action, whose body runs system-elevated, or a flow declared ' +
      '`runAs: \'system\'`. Neither shape is judged by this rule.',
    'A warning, not an error: a grant can live outside this stack, in a set another installed package ' +
      'ships, a platform default, or an assignment made after install. Not judged: a flow that carries an ' +
      'approval node, whose later nodes run as the decider; a node whose object is templated, and a subflow ' +
      'or map callee; an action whose flow this stack does not declare; a platform-provided object and an ' +
      'object this stack does not define; an action no set can invoke at all; and a stack that declares no ' +
      'permission sets.',
  ],
};
