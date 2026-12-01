// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── List-view bulk dispatch (`validate-action-dispatch-contract.ts`) ────────

export const ACTION_DISPATCH_CONTRACT_MISMATCH_EXPLANATION: RuleExplanation = {
  rule: 'action-dispatch-contract-mismatch',
  covers: 'how the two bulk wirings call an action',
  paragraphs: [
    'A selection can run one declared action two ways, and they hand the same body OPPOSITE input. ' +
      'The action placed at `selection` is `execution: \'perRecord\'`: the renderer ' +
      'promotes the action to a def and dispatches it ONCE PER selected row, each call carrying that ' +
      'row\'s `recordId` and no `_selectedIds`. A `bulkActionDefs` entry with ' +
      '`execution: \'aggregate\'` dispatches ONCE for the whole selection, with every selected id in ' +
      '`params._selectedIds` and no `recordId`.',
    'Wired against its declaration, a body misreads its input in silence: one written for the ' +
      'aggregate call reads `_selectedIds` as `undefined` on every per-row call, falls through to its ' +
      'single-record branch and reports success for one row of the selection; one written per record ' +
      'finds no `recordId` on the single aggregate call and throws its own "nothing selected", which ' +
      'reads like a selection bug rather than a wiring one.',
    'Nothing refuses it at runtime: `recordId` and `_selectedIds` are both builtin action params ' +
      '(ADR-0104), so the strict params gate admits either bag, and no single parse sees both ends — ' +
      'an aggregate def lives on the view, the declaration on the action. The verdict names both contracts ' +
      'because the fix is a choice between them.',
    'To fix it, pick the contract the body is actually written for and make both ends say it: change the ' +
      'action\'s `execution` to the wiring\'s when the body was written for the wiring, or rewire it ' +
      '(the `selection` location or the view\'s def) to the declaration when it was written for the declaration. If the two wirings are both wanted, ' +
      'they are two actions: one call and N calls have different side effects, which is why the platform ' +
      'will not silently unify them.',
    'Not reported: an action that declares no `execution` (undeclared is not defaulted to either ' +
      'contract; the ADR-0087 migration `action-bulk-dispatch-contract-undeclared` derives ' +
      'declarations where a wiring is unambiguous); a name declared with different contracts, or ' +
      'declared in one place and undeclared in another, anywhere in the stack\'s one action namespace; ' +
      'an `update` / `delete` def or a hand-inlined `actionDef`; and a name that resolves to no action ' +
      '(`action-name-undefined`).',
  ],
};
