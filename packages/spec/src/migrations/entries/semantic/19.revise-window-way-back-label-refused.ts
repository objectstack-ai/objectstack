// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the label check on the way out of a revise window
// (#45339), an arm of the existing `flow-approval-decision-unrouted` rule.
// Notice only: no key is removed and no D2 conversion exists, because which of a
// window's out-edges is the way back is a choice only the author can make.
export const entry: SemanticMigration = {
  id: 'revise-window-way-back-label-refused',
  surface:
    'The author-time error `flow-approval-decision-unrouted`, run by the runtime publish gate and by `os validate` / '
    + '`lint` / `compile` / `build`, on an `approval_revise` node (the window a returned request waits in) whose '
    + 'out-edges carry labels and none of them is exactly `resubmit`: `Resubmit`, `重新提交` or any other wording. '
    + 'Not judged: a window whose out-edges carry no label, and `fault` edges',
  replacement:
    'Label the edge that leads from the revise window back to the approval step `resubmit`, exactly as written. In '
    + 'Studio, select the edge and set its approval branch to Resubmit',
  reason:
    'A resubmit resumes the window down the out-edge labelled `resubmit`, matched exactly. When the out-edges carry '
    + 'other labels the resubmit is refused `400 VALIDATION_FAILED`, so a request returned for changes could not be '
    + 'submitted again, while validation and publish accepted the flow. Stored flows are not rewritten or refused at '
    + 'boot. The next publish of such a flow is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no flow-approval-decision-unrouted error; a publish of every flow the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
