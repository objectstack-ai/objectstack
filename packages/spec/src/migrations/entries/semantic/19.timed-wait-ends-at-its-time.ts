// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A timed wait ends when its time comes. A semantic entry and not a
// conversion: the senders are clients and host code that no stack holds, and
// whether a wait may be ended early is the flow author's choice.
export const entry: SemanticMigration = {
  id: 'timed-wait-ends-at-its-time',
  surface:
    'A resume of a run that is paused at a `wait` step with `waitEventConfig.eventType: \'timer\'`, sent before its time '
    + 'has come: POST /api/v1/automation/NAME/runs/RUN/resume by a caller without read access to `sys_automation_run`, '
    + 'the client\'s automation.resume, or a bare IAutomationService.resume(runId) in host code',
  replacement:
    'Let the timer wake the run. Where a person or a system may end the wait, author it so: a `wait` with '
    + '`eventType: \'signal\'` and a `signalName`, or a `screen`. An operator continues a timed wait early through the resume route, '
    + 'with read access to `sys_automation_run`. Host code that is itself the operator says so on the signal: '
    + 'resume(runId, { [RESUME_OPERATOR_ADMISSION]: async () => true }), with the symbol from @objectstack/spec/contracts',
  reason:
    'A wait step of the timer kind ends when its time comes. Before that a resume answers 403 PERMISSION_DENIED and says '
    + 'until when the run waits, applies nothing and leaves the run paused. The timer\'s own wake, an operator, and any '
    + 'caller who may resume the run once the time has come continue it. A signal wait is as before',
  acceptanceCriteria:
    'No client or host code logs PERMISSION_DENIED for a run that waits until a time; each run with a timed wait goes on '
    + 'when the timer fires; each wait that someone ends early is a signal wait or a screen, or is ended by an operator.',
};
