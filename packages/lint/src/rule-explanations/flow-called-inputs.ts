// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// `validate-flow-called-inputs.ts`.

export const FLOW_CALLED_INPUT_OBJECT_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-called-input-object-missing',
  covers: 'why a called flow names the object of a record id',
  paragraphs: [
    'A flow works on a row a person sent only if that person may read it. A `subflow` or `map` step asks this of ' +
      'the record ids it hands to the flow it calls, and that flow\'s own definition says which inputs those are ' +
      'and of which object: by `objectName` on the input, or by a `get_record`, `update_record`, `delete_record` or ' +
      'object form step of a literal object that reads the input as its record id, also through a variable an ' +
      '`assignment` sets to it.',
    'Reported where the called flow, or a flow it calls, runs as the system or holds an `approval`, a step hands it a value named `.id`, ' +
      'or the called flow computes a `filter.id` from the input, there or in the variables an earlier ' +
      'step made of it, and none of the above names the object. Set `objectName` on the input in the called flow. ' +
      'Reported too where, for a flow that runs as the system, a `map` step without `itemObject` hands on an item\'s `id`, or a value the flow made of ' +
      'one, there or in a variable: that step fails without `objectName` or `itemObject`.',
    'It is a warning because the value may be something else than a record\'s id. Not judged: the current user\'s ' +
      'id, the id of the run\'s own record, the id of an item whose object the `map` step names (`itemObject`), and ' +
      'a called flow this stack does not define.',
  ],
};

export const FLOW_CALLED_INPUT_NOT_FOLLOWED_EXPLANATION: RuleExplanation = {
  rule: 'flow-called-input-not-followed',
  covers: 'a called flow that reads ids at more places than checked',
  paragraphs: [
    'A `subflow` or `map` step asks, for each record id it hands on, whether the persons who supplied values to the ' +
      'run may read the row. It finds the ids by following the input through the called flow. A name that many loops ' +
      'share, each over a member of the others\' item, a variable that is set to a member of itself in a loop, a long ' +
      'chain of assignments, many variables in a row each set in several ways, loops nested deeper than 32 levels, ' +
      'and flows that together have thousands of such loops, variables and calls are more than it follows. The step ' +
      'then fails.',
    'In the called flow, and in the flows it calls, give each `loop` an `iteratorVariable` of its own, set no ' +
      'variable to a member of itself in a loop, set one variable from another in fewer steps, nest loops less deep, and split a very large flow.',
  ],
};
