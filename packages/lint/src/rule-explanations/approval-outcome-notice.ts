// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// `validate-approval-outcome-notice.ts`.

export const FLOW_APPROVAL_OUTCOME_UNTOLD_EXPLANATION: RuleExplanation = {
  rule: 'flow-approval-outcome-untold',
  covers: 'when an approval ends and nobody tells the submitter',
  paragraphs: [
    'By default the platform tells the person who submitted a request how the approval ended. With ' +
      '`outcomeNotice: \'flow\'` on the approval step the flow does it instead, and with `\'flow_on_approve\'` or ' +
      '`\'flow_on_reject\'` for that one outcome. The platform then sends nothing for it. The rule reports the step ' +
      'and the outcome when no step that could tell anybody can be reached from that `approve` or `reject` edge.',
    'Two changes clear it. Add a `notify` step to the submitter after that edge. Or set `outcomeNotice` so that the ' +
      'platform tells that outcome: leave the key out for both, or name only the outcome your flow does tell.',
    'A step that may tell people in another way counts as a notice, because what it sends is not in the flow: a ' +
      '`script`, an `http` request, a `connector_action` and every step type a plugin adds. So does a `subflow` or ' +
      '`map` step that calls a flow which cannot be read. At `os validate` a called flow is read where the app holds ' +
      'it; when a flow is saved in Studio or through the API, no called flow is read.',
    'Where the decision opens another approval, that later step says who tells the outcome, so the earlier one is ' +
      'not reported for it. In a chain of two, the first step is reported for its rejection and not for its approval.',
    'The first step is reported for its approval after all where the run can pass the second one by, because then no ' +
      'later step tells anybody: a gateway leads past it, the one way on to it has a condition, it approves by itself ' +
      'when it finds nobody (`onEmptyApprovers: \'auto_approve\'`), or it is in a called flow that can be passed in ' +
      'one of these ways. Set `outcomeNotice` so that the platform tells that outcome: it does so only where no later ' +
      'approval opens.',
    'Where the flow does not show whether a later approval is passed by, nothing is reported: several ways on that all ' +
      'have a condition and none is the default, a condition that asks for a recall, a `map` step over an empty list, ' +
      'and a step that approves by itself but names a user among its approvers.',
    'A warning, not an error. Not judged: whom a `notify` step writes to and whether a condition skips it; a notice ' +
      'from another flow or a hook that a record write in this flow starts, or from a flow in another app that calls this one. ' +
      'Where one of these tells the submitter, leave the setting as it is.',
  ],
};
