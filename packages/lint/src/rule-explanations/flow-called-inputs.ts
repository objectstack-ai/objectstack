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
    'Reported where the called flow, or a flow it calls, runs as the system, a step hands it a value named `.id`, ' +
      'or the called flow computes a `filter.id` from the input, there or in an `assignment`, and none of the above ' +
      'names the object. Set `objectName` on the input in the called flow. A called flow that uses the id in another ' +
      'way, such as in a script, is not reported where the value has another name.',
    'It is a warning because the value may be something else than a record\'s id. Not judged: the current user\'s ' +
      'id, the id of the run\'s own record, the id of an item whose object the `map` step names (`itemObject`), and ' +
      'a called flow this stack does not define.',
  ],
};
