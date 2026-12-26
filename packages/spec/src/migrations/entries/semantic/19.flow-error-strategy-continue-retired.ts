// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry of the `flow-error-strategy-continue-removed` family. The
// conversion keeps each flow stopping where it stopped; whether its author
// wants it to go on is not in the metadata.
export const entry: SemanticMigration = {
  id: 'flow-error-strategy-continue-retired',
  surface: "flow.errorHandling.strategy: 'continue'",
  replacement:
    "`strategy: 'continue_on_error'` where the flow should record a failed node and go on to the next one, or "
    + "`strategy: 'fail'` (the default) where it should stop. To handle one node's failure differently, draw a "
    + '`fault` edge from that node; to skip the rest of one loop item, wrap the loop body in a `try_catch` node',
  reason:
    "`'continue'` parsed and was never read, so such a flow has always stopped at the failed node (ADR-0049). The D2 "
    + "conversion `flow-error-strategy-continue-removed` writes `'fail'`, which changes nothing the flow does. What it "
    + "cannot decide is whether the flow should start to go on: under `'continue_on_error'` the nodes after a failed "
    + 'one run, which can write records or send messages that such a flow has never written or sent',
  acceptanceCriteria:
    "No flow declares `errorHandling.strategy: 'continue'`: `os validate` refuses it with the replacement. For every "
    + "flow the conversion's notices name, someone who owns the flow read the nodes that follow a possible failure and "
    + "chose: the flow declares `'continue_on_error'`, or it keeps `'fail'` by decision.",
  conversionIds: ['flow-error-strategy-continue-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
