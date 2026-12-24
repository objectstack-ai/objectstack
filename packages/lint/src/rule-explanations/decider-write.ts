// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Approval flows that write as a person (`validate-decider-write-ungranted.ts`) ──

export const FLOW_DECIDER_WRITE_UNGRANTED_EXPLANATION: RuleExplanation = {
  rule: 'flow-decider-write-ungranted',
  covers: 'whose rights each step has, and which writes are judged',
  paragraphs: [
    'A flow that runs `runAs: \'user\'` (the default) changes whose rights it has as it goes. The steps before the ' +
      'first approval run as the person who created or changed the record; the steps after an approval run as the ' +
      'person who decided it. An approver often may read the record and not edit it, so the step that writes the ' +
      'decision back is refused: the decision is recorded, the run fails and the record keeps its old status. An ' +
      'author testing as an administrator never sees it.',
    'An approver named by position holds the permission sets the position names in `permissionSets`, with those of ' +
      'the `everyone` position. The write is reported when none of them grants the verb (`allowCreate`, `allowEdit` ' +
      'or `allowDelete`) on the object, or when a field it sets is declared in `fields` by one of them and made ' +
      '`editable` by none.',
    'For any other approver (a user, a manager, a team), and for a position that names no permission set, the ' +
      'metadata does not say which sets the person holds. The write is then reported only when no permission set ' +
      'that reads the object allows it on its own.',
    'The person who starts the flow is judged as each position, and each permission set no position names, that may ' +
      'make the change the flow starts on. A flow no record change starts is judged from its first approval on.',
    'Two remedies clear it. Declare `runAs: \'system\'` on the flow (Run as in Studio), when the flow should write ' +
      'what these people may not write by hand. Or grant the right in a permission set they hold. A flow of type ' +
      '`autolaunched` that a person starts by a button may not be elevated, so only the second is offered there.',
    'A warning, not an error: a set can be given to a person directly and a person can hold two positions, and ' +
      'neither is metadata. Not judged: a flow declared `runAs: \'system\'` or without an approval node; the steps ' +
      'after a sent-back request, up to the next approval; an approver by organization membership level or ' +
      '`platform_admin`; a node whose object is templated, provided by the platform or not in this stack; which ' +
      'records a person reaches (sharing, write depth); and a stack that declares no permission sets.',
  ],
};
