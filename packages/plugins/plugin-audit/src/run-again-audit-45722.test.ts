// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `action_invocation` row of a press on Run Again (#45722) names the job,
 * on a refusal too, and the job run it started. `run_id` stays what it was: the
 * paused flow run a `resume_run` continued.
 */

import { describe, expect, it } from 'vitest';
import { buildActionInvocationAuditRow, type ActionInvocationAuditEvent } from './action-invocation-audit.js';

const PRESS: ActionInvocationAuditEvent = {
  context: { userId: 'usr_1', surface: 'rest' },
  actionName: 'run_again',
  objectName: 'sys_job_run',
  recordId: 'run_1',
  branch: 'api',
  outcome: 'succeeded',
};
const metadata = (event: ActionInvocationAuditEvent) =>
  JSON.parse(String(buildActionInvocationAuditRow(event).metadata)) as Record<string, unknown>;

describe('the audit row of a press on Run Again (#45722)', () => {
  it('names the job and the run it started, under keys of their own', () => {
    expect(metadata({ ...PRESS, job: { name: 'nightly', runId: 'run_2' } })).toEqual({
      surface: 'rest', action_name: 'run_again', branch: 'api', outcome: 'succeeded', job_name: 'nightly', job_run_id: 'run_2',
    });
  });

  it('names the job when nothing was started', () => {
    expect(metadata({ ...PRESS, outcome: 'failed', status: 409, job: { name: 'nightly' } })).toEqual({
      surface: 'rest', action_name: 'run_again', branch: 'api', outcome: 'failed', status: 409, job_name: 'nightly',
    });
  });

  it('every other action writes neither key', () => {
    const row = metadata({ ...PRESS, actionName: 'approve', runId: 'flow_run_7' });
    expect(row.run_id).toBe('flow_run_7');
    expect(Object.keys(row).filter((key) => key.startsWith('job'))).toEqual([]);
  });
});
