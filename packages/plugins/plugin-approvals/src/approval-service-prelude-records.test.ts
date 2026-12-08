// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38665 step 0a-6] The schema-read delegated objects and the participant
 * probe, the record-delete cancel and voided-run chain bounds, the root-run,
 * record-run and auto-outcome types, and the run step record with its
 * stored-label reader moved out of `approval-service.ts` into
 * `approval-service/read-doors.ts`, `approval-service/limits.ts`,
 * `approval-service/node-runs.ts` and `approval-service/run-step-record.ts`.
 * These pins drive each moved value through its own module; the type pins are
 * read by the package's test-layer type check (`tsconfig.test.json`).
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import { type ParticipantProbe, SCHEMA_READ_DELEGATED_OBJECTS } from './approval-service/read-doors.js';
import { RECORD_DELETE_CANCEL_LIMIT, VOIDED_RUN_CHAIN_MAX_HOPS } from './approval-service/limits.js';
import type { ApprovalNodeAutoOutcome, ApprovalRecordRun, ApprovalRootRun } from './approval-service/node-runs.js';
import { type RunStepRecord, runStoredLabel } from './approval-service/run-step-record.js';
import { runStoredLabel as runStoredLabelOfService } from './approval-service.js';
import type * as Service from './approval-service.js';
import type * as Entry from './index.js';

describe('read-doors.ts: SCHEMA_READ_DELEGATED_OBJECTS', () => {
  it('names exactly the two objects that declare the approvals schema-read delegate', () => {
    expect([...SCHEMA_READ_DELEGATED_OBJECTS].sort()).toEqual(['sys_approval_action', 'sys_approval_request']);
  });

  it('does not speak for the other approval tables or a blank name', () => {
    for (const name of ['sys_approval_approver', 'sys_approval_token', 'sys_approval_delegation', 'sys_approval', '']) {
      expect(SCHEMA_READ_DELEGATED_OBJECTS.has(name), name).toBe(false);
    }
  });
});

describe('read-doors.ts: ParticipantProbe', () => {
  it('reads one of three approval tables by request id or by id, with its organization flag', () => {
    expectTypeOf<ParticipantProbe['object']>().toEqualTypeOf<
      'sys_approval_approver' | 'sys_approval_request' | 'sys_approval_action'
    >();
    expectTypeOf<ParticipantProbe['key']>().toEqualTypeOf<'id' | 'request_id'>();
    expectTypeOf<ParticipantProbe['where']>().toEqualTypeOf<Record<string, unknown>>();
    expectTypeOf<ParticipantProbe['orgScoped']>().toEqualTypeOf<boolean>();

    const probe = {
      object: 'sys_approval_approver',
      where: { user_id: 'u1' },
      key: 'request_id',
      orgScoped: false,
    } satisfies ParticipantProbe;
    expect(probe.key).toBe('request_id');
  });
});

describe('limits.ts: the walk bounds', () => {
  it('cancels at most 200 pending requests for one deleted record', () => {
    expect(RECORD_DELETE_CANCEL_LIMIT).toBe(200);
    expectTypeOf<typeof RECORD_DELETE_CANCEL_LIMIT>().toEqualTypeOf<200>();
  });

  it('walks at most 32 hops down a chain of parked runs', () => {
    expect(VOIDED_RUN_CHAIN_MAX_HOPS).toBe(32);
    expectTypeOf<typeof VOIDED_RUN_CHAIN_MAX_HOPS>().toEqualTypeOf<32>();
  });
});

describe('node-runs.ts: what a node is handed and what opening it can answer', () => {
  it('mirrors the root run as the automation service hands it', () => {
    expectTypeOf<ApprovalRootRun>().toEqualTypeOf<{
      runId: string;
      flowName: string;
      object: string | null;
      startedAt: string;
    }>();
  });

  it('mirrors the record run as the automation service hands it', () => {
    expectTypeOf<ApprovalRecordRun>().toEqualTypeOf<{
      runId: string;
      object: string | null;
      recordId: string | null;
    }>();
  });

  it('answers an empty slate waved through as an auto-approval, not a request', () => {
    expectTypeOf<ApprovalNodeAutoOutcome>().toEqualTypeOf<{ autoApproved: true; reason: 'empty_approvers' }>();
  });

  it('is the same type under its name on approval-service.ts and the package entry', () => {
    expectTypeOf<Service.ApprovalRootRun>().toEqualTypeOf<ApprovalRootRun>();
    expectTypeOf<Service.ApprovalRecordRun>().toEqualTypeOf<ApprovalRecordRun>();
    expectTypeOf<Service.ApprovalNodeAutoOutcome>().toEqualTypeOf<ApprovalNodeAutoOutcome>();
    expectTypeOf<Entry.ApprovalRootRun>().toEqualTypeOf<ApprovalRootRun>();
    expectTypeOf<Entry.ApprovalRecordRun>().toEqualTypeOf<ApprovalRecordRun>();
    expectTypeOf<Entry.ApprovalNodeAutoOutcome>().toEqualTypeOf<ApprovalNodeAutoOutcome>();
  });
});

describe('run-step-record.ts: runStoredLabel', () => {
  const record = (ranArmed: boolean): RunStepRecord => ({
    rows: [{ id: 'req_1' }],
    stored: new Map([['approve_1', 'Manager review']]),
    ranArmed,
  });

  it('serves the label a request of the run stored while the run is not known to have run the armed body', () => {
    expect(runStoredLabel(record(false), 'approve_1')).toBe('Manager review');
  });

  it('serves nothing for a node no request of the run stored a label for', () => {
    expect(runStoredLabel(record(false), 'approve_2')).toBeUndefined();
  });

  it('serves nothing once the run is known to have run the armed body', () => {
    expect(runStoredLabel(record(true), 'approve_1')).toBeUndefined();
  });

  it('serves nothing when there is no run record', () => {
    expect(runStoredLabel(undefined, 'approve_1')).toBeUndefined();
  });

  it('is the one function approval-service.ts re-exports for the ADR-0162 anchor', () => {
    expect(runStoredLabelOfService).toBe(runStoredLabel);
  });

  it('keeps the record shape the run step reader fills', () => {
    expectTypeOf<RunStepRecord>().toEqualTypeOf<{ rows: any[]; stored: Map<string, string>; ranArmed: boolean }>();
  });
});
