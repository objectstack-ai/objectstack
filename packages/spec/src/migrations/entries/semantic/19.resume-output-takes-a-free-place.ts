// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A resume's `output` takes a place the run holds nothing in. A semantic entry
// and not a conversion: which name a flow keeps its own value under, and what a
// step is called, are the author's choice, and the senders are producers no
// stack holds.
export const entry: SemanticMigration = {
  id: 'resume-output-takes-a-free-place',
  surface:
    'A caller\'s resume of a paused flow run (POST /api/v1/automation/NAME/runs/RUN/resume, the client\'s '
    + 'automation.resume, IAutomationService.resume) whose `output` has a key that would land on, inside or above a name '
    + 'the run holds: a step whose id is also the name of a variable, of a column of the trigger record, `record` or '
    + '`previous`; a key the step itself published at its pause (`waitUntil` of a timed `wait`); the place of another '
    + 'step of the flow, run or not, where one step\'s id is the start of the other\'s (`ask` and `ask.calc`); a variable '
    + 'declared under the step\'s id that has a default or came in with the start; or, where the flow comes back to the step, a value of an earlier answer '
    + 'that the flow has changed since. Also a key that runs into a list, one an earlier answer of the step holds or one sent '
    + 'in the same `output`, by a number or by a name; and a key of more than 100 dot-separated parts, or keys of more than '
    + '10,000 parts together. And a start whose record has a column, or whose flow declares a variable, with a '
    + '`.$` in its name: no variable is bound under it',
  replacement:
    'Give each waiting step an id that no variable has and that starts no other step\'s id: a `wait` step `payment` beside '
    + 'an object variable `payment` becomes `wait_payment`, and the flow reads `wait_payment.amount`. Leave out of `output` '
    + 'what the step publishes. Declare a variable that is the place for an answer (`wait_payment.amount`) with no '
    + '`defaultValue`, and let the condition ask whether the answer is there: `has(vars.wait_payment) && '
    + 'has(vars.wait_payment.amount) && vars.wait_payment.amount > 0`. Where the flow works on a value that came in `output`, assign the result to a name of the '
    + 'flow\'s own (`note_clean`) and leave the step\'s name (`ask.note`) as it was sent. Send a list whole: `items`, never '
    + '`items.0` beside it, and deep data as an object under a short name. Read a column with a `.$` in its '
    + 'name through `record`, and give a declared variable a name without one',
  reason:
    'A resume may add to a run and may not write over what the run holds. A key whose place is held answers 400 '
    + 'INVALID_SIGNAL and names the key; { "calc.fee": 1 } and { "calc": { "fee": 1 } } are one place. The refused resume '
    + 'applies nothing and leaves the run paused. When a flow comes back to a waiting step, what an earlier resume of that '
    + 'step sent may be sent again as long as nothing changed it. A run that is already paused at such a second round when '
    + 'the release is installed holds no record of the earlier answer, so the same name is refused there; a resume '
    + 'without that name goes on. An approval\'s decision and the `inputs` of a screen are as before',
  acceptanceCriteria:
    'Registering the flows logs no line that a step waits for a resume and its id is taken, and no line that a declared '
    + 'variable has a `.$` in its name and is not bound at a start; no producer logs '
    + 'INVALID_SIGNAL on a resume; each flow that comes back to a waiting step takes its second answer; and the runs that '
    + 'were paused at a second round at the upgrade are continued.',
};
