// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The record ids a subflow or map step hands to the flow it calls are read by
// everybody who supplied values to the run. A semantic entry and not a
// conversion: which object an id is of, and whose rows a batch may work on, is
// known to the flow's author.
export const entry: SemanticMigration = {
  id: 'called-flow-input-is-a-readable-record',
  surface: 'flows[].nodes[].config.input of a `subflow` or `map` node, flows[].variables[].objectName of the flow its `flowName` names, and a flow that a write of another flow starts',
  replacement:
    'Declare `objectName` on each input of a called flow that holds a record\'s id. Where a step hands on the id of a row '
    + 'its person may not read, hand on the id of a row they may read and let the called flow, declared `runAs: \'system\'`, '
    + 'read the other id from it, or start the flow on a schedule. Write an id that is a literal in the '
    + 'step\'s `input` in the called flow instead. In a called flow that compares such an id with a number, convert it with `int()`. There, set no variable to a '
    + 'member of itself in a loop',
  reason:
    'A flow works on a row a person sent only if that person may read it. Before a `subflow` or `map` step starts the flow it '
    + 'calls, everybody who supplied values to the run must be able to read each row whose id the called flow reads from its '
    + 'input, also inside a list or an object, or the step fails with `RECORD_NOT_FOUND`. A whole number that is such an '
    + 'id reaches the called flow as its text where somebody is asked, and as a number where nobody is. A flow that another flow\'s write starts takes its values from those who '
    + 'supplied them to that flow\'s run. The start of a flow that calls itself with its inputs under each other\'s names '
    + 'asks about each of them',
  acceptanceCriteria:
    'objectstack validate reports no `flow-called-input-object-missing` and no `flow-called-input-not-followed`; each flow with a `subflow` or `map` step runs once as '
    + 'a person who may read its rows and completes; no run fails with `an input names a record of`.',
};
