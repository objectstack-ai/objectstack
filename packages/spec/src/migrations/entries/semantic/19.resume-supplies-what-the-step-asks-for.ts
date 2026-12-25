// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A resume supplies what the waiting step asks for, in data and in route. A
// semantic entry and not a conversion: the senders are the producers and
// clients that call the resume route, which no stack holds, and which step a
// flow should read their data from is the author's choice.
export const entry: SemanticMigration = {
  id: 'resume-supplies-what-the-step-asks-for',
  surface:
    'A caller\'s resume of a paused flow run (POST /api/v1/automation/NAME/runs/RUN/resume, the client\'s '
    + 'automation.resume, MCP resume_run, IAutomationService.resume) that sends `inputs` (or its alias `variables`) to a '
    + 'step that asks for none — a `wait`, a `screen` with only a title or text, a pausing node of a plugin that shows '
    + 'no screen — or, at an object-form `screen`, any name but its `idVariable`; that sends a `branchLabel` to a step '
    + 'with a condition on one of its out-edges; or that sends, in `inputs` or in `output`, '
    + 'the id of a record the caller cannot read where the flow reads it as a record id',
  replacement:
    'Send the data of an event as `output`: { "inputs": { "amount": 120 } } to a wait step `wait_payment` becomes '
    + '{ "output": { "amount": 120 } }, and the flow reads `wait_payment.amount` where it read `amount`. Send {} to a step that '
    + 'asks for nothing, and only the `idVariable` to an object form. Leave `branchLabel` out where the out-edges carry '
    + 'conditions, and let a condition read the value: { "output": { "approved": true } } with the edge condition '
    + '`wait_payment.approved == true`. To let the caller give a value of the flow by name, ask for it: a `screen` with '
    + 'that field. Give a producer that sends a record id read access to that record',
  reason:
    'A caller that continues a run supplies only what the waiting step asks for. Any other name answers 400 '
    + '(INVALID_SCREEN_INPUT at a screen, INVALID_SIGNAL elsewhere), and so does a `branchLabel` where conditions '
    + 'decide the branch. A record id sent for an object form, a `lookup` field or a field the flow reads as a record id is loaded in the '
    + 'caller\'s own scope, as a start\'s record ids are, and so is a value of `output` the flow reads as a record id under '
    + 'the step\'s id (`wait_payment.order_id`); one out of reach answers 404 RECORD_NOT_FOUND. A refused '
    + 'resume applies nothing and leaves the run paused. A screen\'s declared fields, an approval\'s decision and a step whose labelled out-edges carry no condition are as before',
  acceptanceCriteria:
    'Every producer that continues a wait step gets a 2xx, and the run reads what it sent under the step\'s id; no '
    + 'client logs INVALID_SIGNAL or INVALID_SCREEN_INPUT on a resume; each screen flow runs to its end from the '
    + 'Console for a user who can read the records it picks and creates; '
    + 'and a producer that sends a record id does so as a user who can read that record.',
};
