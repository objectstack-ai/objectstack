// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapCollection } from '../../walk.js';
import { isDict } from '../shared.js';

/**
 * A flow's `errorHandling.strategy: 'continue'` becomes `'fail'` (protocol 19).
 *
 * The word was accepted and never read: the engine asked only about `'retry'`,
 * so a flow that said `'continue'` stopped at the failed node exactly as one
 * that says `'fail'`. Protocol 19 gives the behaviour the word promised to a
 * NEW word, `'continue_on_error'`, and this entry writes down what the old one
 * always did. A stored flow therefore runs as before until its owner chooses.
 *
 * ⚠️ The new word is what makes this entry safe to replay for ever. Data at rest
 * replays the whole table at every load, and nothing in a stored flow says when
 * it was written: had `'continue'` itself started to work, this entry would undo
 * each new choice of it, and without this entry each old one would change what
 * a running flow does on upgrade.
 *
 * Only a flow's own block is read. `submitBehavior.kind: 'continue'` on a form
 * and a node's `timeoutBehavior` are other vocabularies.
 */
const flowErrorStrategyContinueRemoved: MetadataConversion = {
  id: 'flow-error-strategy-continue-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface: 'flow.errorHandling.strategy',
  summary:
    "a flow's 'errorHandling.strategy: continue' becomes 'fail', which is what it always did; a flow that should go "
    + "on past a failed node declares 'continue_on_error'",
  apply(stack, emit) {
    return mapCollection(stack, 'flows', (flow, flowPath) => {
      if (!isDict(flow.errorHandling) || flow.errorHandling.strategy !== 'continue') return flow;
      emit({
        // The flow's name, beside the path's index: the word is gone after this
        // pass, so the notice is where its owner finds which flow to choose for.
        from: `strategy "continue" in flow '${String(flow.name)}'`,
        to: 'fail',
        path: `${flowPath}.errorHandling.strategy`,
      });
      return { ...flow, errorHandling: { ...flow.errorHandling, strategy: 'fail' } };
    });
  },
  fixture: {
    before: {
      flows: [
        {
          name: 'nightly_sync',
          nodes: [{ id: 'start', type: 'start' }],
          errorHandling: { strategy: 'continue', maxRetries: 0 },
        },
        // The working word, and the two that always worked: ride through untouched.
        { name: 'send_reminders', nodes: [{ id: 'start', type: 'start' }], errorHandling: { strategy: 'continue_on_error' } },
        { name: 'charge_card', nodes: [{ id: 'start', type: 'start' }], errorHandling: { strategy: 'fail' } },
        { name: 'no_block', nodes: [{ id: 'start', type: 'start' }] },
      ],
    },
    after: {
      flows: [
        {
          name: 'nightly_sync',
          nodes: [{ id: 'start', type: 'start' }],
          errorHandling: { strategy: 'fail', maxRetries: 0 },
        },
        { name: 'send_reminders', nodes: [{ id: 'start', type: 'start' }], errorHandling: { strategy: 'continue_on_error' } },
        { name: 'charge_card', nodes: [{ id: 'start', type: 'start' }], errorHandling: { strategy: 'fail' } },
        { name: 'no_block', nodes: [{ id: 'start', type: 'start' }] },
      ],
    },
    expectedNotices: 1,
  },
};

export { flowErrorStrategyContinueRemoved };
