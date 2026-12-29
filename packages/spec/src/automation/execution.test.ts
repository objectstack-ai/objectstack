import { describe, it, expect } from 'vitest';
import {
  ExecutionStatus,
  ExecutionStepLogSchema,
  ExecutionLogSchema,
  ExecutionErrorSeverity,
  ExecutionErrorSchema,
  CheckpointSchema,
  ConcurrencyPolicySchema,
  FlowRunSummarySchema,
  FlowRunNodeSummarySchema,
  ExecutionStepMetricsSchema,
  FlowRefusedWritesSchema,
} from './execution.zod';

// ==========================================
// Execution Status
// ==========================================

describe('ExecutionStatus', () => {
  it('should accept all valid statuses', () => {
    const valid = ['pending', 'running', 'paused', 'completed', 'failed', 'cancelled', 'timed_out', 'retrying', 'refused', 'missed'];
    valid.forEach((v) => {
      expect(() => ExecutionStatus.parse(v)).not.toThrow();
    });
  });

  it('names the refused and missed terminals — each appended LAST, so every `.options` index reader keeps its positions', () => {
    expect(ExecutionStatus.options).toHaveLength(10);
    expect(ExecutionStatus.options[8]).toBe('refused');
    expect(ExecutionStatus.options.at(-1)).toBe('missed');
    expect(ExecutionStatus.options.slice(0, 8)).toEqual(
      ['pending', 'running', 'paused', 'completed', 'failed', 'cancelled', 'timed_out', 'retrying'],
    );
    // Distinct members, not aliases: a refusal is a successful evaluation that
    // said no, a failure is a throw.
    expect(ExecutionStatus.safeParse('refused').success).toBe(true);
    expect(ExecutionStatus.safeParse('failed').success).toBe(true);
    expect(ExecutionStatus.safeParse('rejected').success).toBe(false);
    // `missed` is its own member, not a spelling of `cancelled` or `failed`.
    expect(ExecutionStatus.safeParse('missed').success).toBe(true);
    expect(ExecutionStatus.safeParse('skipped').success).toBe(false);
  });

  it('should reject invalid statuses', () => {
    expect(() => ExecutionStatus.parse('active')).toThrow();
    expect(() => ExecutionStatus.parse('RUNNING')).toThrow();
    expect(() => ExecutionStatus.parse('')).toThrow();
  });
});

// ==========================================
// Execution Step Log
// ==========================================

describe('ExecutionStepMetricsSchema', () => {
  // #15617 — the failure slot a delegating node rolls its child's contained
  // failures through. `z.object` STRIPS an undeclared key on parse, so keeping
  // the value through the parse is what proves the declaration exists.
  it('declares `failures` — a delegating step keeps its child\'s contained-failure count through the parse', () => {
    const metrics = ExecutionStepMetricsSchema.parse({ selected: 5, acted: 4, failures: 1 });
    expect(metrics.failures).toBe(1);
    expect(metrics).toEqual({ selected: 5, acted: 4, failures: 1 });
  });

  it('leaves `failures` absent on a step that delegated nothing — absent is not zero, and is not defaulted', () => {
    const metrics = ExecutionStepMetricsSchema.parse({ selected: 1, acted: 1 });
    expect(metrics.failures).toBeUndefined();
    expect(Object.keys(metrics)).not.toContain('failures');
  });

  it('rejects a negative or fractional `failures`', () => {
    expect(ExecutionStepMetricsSchema.safeParse({ failures: -1 }).success).toBe(false);
    expect(ExecutionStepMetricsSchema.safeParse({ failures: 1.5 }).success).toBe(false);
  });

  it('says at the point of use which shape it is for, and that it is not the step\'s own outcome', () => {
    // The carve-out has to be readable where a consumer reads the field, not
    // only in a paragraph above the schema: the describe names both delegating
    // node kinds and separates the slot from the step's own `status`.
    const doc = ExecutionStepMetricsSchema.shape.failures.description ?? '';
    expect(doc).toContain('`subflow`');
    expect(doc).toContain('`map`');
    expect(doc).toContain('`summary.failed`');
    expect(doc).toContain('NOT this execution');
  });

  it('states the failed-child rule for the MIXED case, the departure from `acted`, and the third absence arm — at the point of use', () => {
    // A child that contained failures and THEN failed is not a third case: the
    // failed-child rule holds whether or not the child also contained, and
    // that has to be readable on the field, because `acted` does the opposite
    // (it carries a failed child's writes) and an implementer who mirrors
    // `acted` here double-counts on the failed arm. The third absence arm is
    // the window between this landing and the producer populating the slot.
    const doc = ExecutionStepMetricsSchema.shape.failures.description ?? '';
    expect(doc).toContain('whether or not it also contained failures before it failed');
    expect(doc).toContain('unlike `acted`');
    expect(doc).toContain('or the producer did not track it');
  });
});

describe('ExecutionStepLogSchema', () => {
  it('should accept a valid step log', () => {
    const step = ExecutionStepLogSchema.parse({
      nodeId: 'check_amount',
      nodeType: 'decision',
      status: 'success',
      startedAt: '2026-02-01T10:00:00Z',
      completedAt: '2026-02-01T10:00:01Z',
      durationMs: 5,
    });
    expect(step.nodeId).toBe('check_amount');
    expect(step.status).toBe('success');
    expect(step.durationMs).toBe(5);
  });

  it('should accept a step log with error details', () => {
    const step = ExecutionStepLogSchema.parse({
      nodeId: 'http',
      nodeType: 'http',
      nodeLabel: 'Call External API',
      status: 'failure',
      startedAt: '2026-02-01T10:00:00Z',
      error: {
        code: 'HTTP_TIMEOUT',
        message: 'Request timed out after 30s',
        stack: 'Error: Request timed out\n  at ...',
      },
      retryAttempt: 2,
    });
    expect(step.status).toBe('failure');
    expect(step.error?.code).toBe('HTTP_TIMEOUT');
    expect(step.retryAttempt).toBe(2);
  });

  describe('refusedWrites', () => {
    const base = { nodeId: 'enroll', nodeType: 'create_record', status: 'success' as const, startedAt: '2026-02-01T10:00:00Z' };
    const entry = {
      object: 'crm_member', total: 3, written: 1, refused: 2,
      first: { code: 'UNIQUE_VIOLATION' as const, message: 'Already a member', userMessage: 'This person is in the campaign.' },
    };

    it('a step keeps the member whole, and none is invented on a step without it', () => {
      expect(ExecutionStepLogSchema.parse({ ...base, refusedWrites: [entry] }).refusedWrites).toEqual([entry]);
      expect('refusedWrites' in ExecutionStepLogSchema.parse(base)).toBe(false);
    });

    it('`first` and its `userMessage` are optional', () => {
      const { first, ...counts } = entry;
      expect(FlowRefusedWritesSchema.parse(counts)).toEqual(counts);
      const { userMessage: _u, ...pair } = first;
      expect(FlowRefusedWritesSchema.parse({ ...counts, first: pair }).first).toEqual(pair);
    });

    it('refuses an entry that refused nothing, and a code outside the wire vocabulary', () => {
      expect(FlowRefusedWritesSchema.safeParse({ ...entry, refused: 0 }).success).toBe(false);
      const res = FlowRefusedWritesSchema.safeParse({ ...entry, first: { ...entry.first, code: 'NOT_A_CODE' } });
      expect(res.error?.issues[0].path).toEqual(['first', 'code']);
    });
  });

  // The run-history routes serve the step log the engine wrote, and the
  // engine writes both of these on a step that ran: the schema has to name
  // them, or a reader parsing the run strips them away.
  describe('warnings / droppedFields', () => {
    const base = {
      nodeId: 'mark_approved',
      nodeType: 'update_record',
      status: 'success' as const,
      startedAt: '2026-02-01T10:00:00Z',
    };
    const drop = { object: 'expense_report', fields: ['status'], reason: 'readonly' as const };

    it('a step carrying both members parses and keeps them', () => {
      const step = ExecutionStepLogSchema.parse({
        ...base,
        warnings: ['update_record: field "status" on expense_report is readonly and was not written'],
        droppedFields: [drop],
      });
      expect(step.warnings).toEqual(['update_record: field "status" on expense_report is readonly and was not written']);
      expect(step.droppedFields).toEqual([drop]);
    });

    it('a step without either member still parses, and neither is invented', () => {
      const step = ExecutionStepLogSchema.parse(base);
      expect('warnings' in step).toBe(false);
      expect('droppedFields' in step).toBe(false);
    });

    it('the run log a run-history route serves keeps both members on its steps', () => {
      const log = ExecutionLogSchema.parse({
        id: 'exec_drop',
        flowName: 'approve_expense',
        status: 'completed',
        trigger: { type: 'manual' },
        steps: [{ ...base, warnings: ['w'], droppedFields: [drop] }],
        startedAt: '2026-02-01T10:00:00Z',
      });
      expect(log.steps[0].warnings).toEqual(['w']);
      expect(log.steps[0].droppedFields).toEqual([drop]);
    });

    it('droppedFields is the data engine\'s own event: an element off that shape is refused at its path', () => {
      const res = ExecutionStepLogSchema.safeParse({
        ...base,
        droppedFields: [{ object: 'expense_report', fields: ['status'], reason: 'no_such_reason' }],
      });
      expect(res.success).toBe(false);
      expect(res.error?.issues[0].path).toEqual(['droppedFields', 0, 'reason']);
    });

    it('warnings are strings: a non-string entry is refused at its path', () => {
      const res = ExecutionStepLogSchema.safeParse({ ...base, warnings: [{ message: 'w' }] });
      expect(res.success).toBe(false);
      expect(res.error?.issues[0].path).toEqual(['warnings', 0]);
    });
  });

  it('should accept a step log with input/output', () => {
    const step = ExecutionStepLogSchema.parse({
      nodeId: 'transform',
      nodeType: 'assignment',
      status: 'success',
      startedAt: '2026-02-01T10:00:00Z',
      input: { recordId: 'rec_123' },
      output: { name: 'Acme Corp' },
    });
    expect(step.input).toEqual({ recordId: 'rec_123' });
    expect(step.output).toEqual({ name: 'Acme Corp' });
  });

  it('should reject missing required fields', () => {
    expect(() => ExecutionStepLogSchema.parse({
      nodeId: 'start',
      status: 'success',
      startedAt: '2026-02-01T10:00:00Z',
    })).toThrow(); // missing nodeType

    expect(() => ExecutionStepLogSchema.parse({
      nodeId: 'start',
      nodeType: 'start',
      startedAt: '2026-02-01T10:00:00Z',
    })).toThrow(); // missing status
  });

  it('a step inside a try/catch region nested in a loop body carries the enclosing loop iteration with regionKind still `try`', () => {
    // `loop { body: [ try_catch { try, catch } ] }` — the containment spelling
    // for a per-iteration failure that must not end the sweep. The try region
    // has no index of its own, so `iteration` is the LOOP's; `regionKind`
    // keeps naming the region that ran the step. Both at once is what makes a
    // caught per-row failure attributable to its row.
    const step = ExecutionStepLogSchema.parse({
      nodeId: 'charge',
      nodeType: 'http',
      status: 'failure',
      startedAt: '2026-01-01T00:00:00Z',
      parentNodeId: 'guard',
      regionKind: 'try',
      iteration: 3,
      error: { code: 'NODE_FAILURE', message: 'card declined' },
    });
    expect(step.parentNodeId).toBe('guard');
    expect(step.regionKind).toBe('try');
    expect(step.iteration).toBe(3);
    // Only a `parallel` branch has an index of its own; a try/catch region
    // never carries `branch`, so the key is absent — not `0`, not `null`.
    expect(step.branch).toBeUndefined();
    expect('branch' in step).toBe(false);
  });

  it('a step inside a parallel branch nested in a loop body carries the loop iteration on `iteration` and the branch index on `branch`', () => {
    // `loop { body: [ parallel { branches: [A, B] } ] }` — `iteration` is
    // single-valued (the enclosing LOOP's, carried through any nesting) and a
    // parallel region, which DOES have an index of its own, reports it on
    // `branch`. Both at once is what makes a per-row failure inside a branch
    // attributable to its row; under the old one-field-two-meanings declaration
    // the branch index displaced the loop iteration and the row was lost.
    const step = ExecutionStepLogSchema.parse({
      nodeId: 'notify',
      nodeType: 'email',
      status: 'failure',
      startedAt: '2026-01-01T00:00:00Z',
      parentNodeId: 'fan_out',
      regionKind: 'parallel-branch',
      iteration: 3,
      branch: 1,
      error: { code: 'NODE_FAILURE', message: 'mailbox unavailable' },
    });
    expect(step.parentNodeId).toBe('fan_out');
    expect(step.regionKind).toBe('parallel-branch');
    expect(step.iteration).toBe(3);
    expect(step.branch).toBe(1);
  });

  it('a `success` step that delegated to a child carries the child\'s contained failures on `metrics.failures`', () => {
    // The card's shape: `loop { subflow(child) }`, one iteration whose child
    // COMPLETED while losing a row. The subflow step itself succeeded — the
    // failure is the child's, contained — so `status` stays `success` and the
    // count rides on the metrics, not on the step's own outcome.
    const step = ExecutionStepLogSchema.parse({
      nodeId: 'call',
      nodeType: 'subflow',
      status: 'success',
      startedAt: '2026-09-05T00:00:00Z',
      iteration: 4,
      regionKind: 'loop-body',
      metrics: { selected: 1, acted: 0, failures: 1 },
    });
    expect(step.status).toBe('success');
    expect(step.metrics?.failures).toBe(1);
  });

  it('`branch: 0` — the first branch — survives the parse as 0', () => {
    // Zero is a real index; a falsy-check anywhere on the way would drop it.
    const step = ExecutionStepLogSchema.parse({
      nodeId: 'notify',
      nodeType: 'email',
      status: 'success',
      startedAt: '2026-01-01T00:00:00Z',
      parentNodeId: 'fan_out',
      regionKind: 'parallel-branch',
      branch: 0,
    });
    expect(step.branch).toBe(0);
    expect(step.iteration).toBeUndefined();
  });

  it.each([
    [-1, 'too_small'],
    [1.5, 'invalid_type'],
  ])('refuses `branch: %j` with one zod issue at path ["branch"] (code %s)', (value, code) => {
    // A branch index is a zero-based integer, like `iteration`. The assertion
    // is on the issue's PATH and CODE, not on "it threw": a refusal from some
    // other key would otherwise pass for this one.
    const result = ExecutionStepLogSchema.safeParse({
      nodeId: 'notify',
      nodeType: 'email',
      status: 'success',
      startedAt: '2026-01-01T00:00:00Z',
      parentNodeId: 'fan_out',
      regionKind: 'parallel-branch',
      iteration: 0,
      branch: value,
    });
    expect(result.success).toBe(false);
    const issues = result.success ? [] : result.error.issues;
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toEqual(['branch']);
    expect(issues[0].code).toBe(code);
  });
});

// ==========================================
// Execution Log
// ==========================================

describe('ExecutionLogSchema', () => {
  const validStep = {
    nodeId: 'start',
    nodeType: 'start',
    status: 'success' as const,
    startedAt: '2026-02-01T10:00:00Z',
    durationMs: 1,
  };

  it('should accept a full execution log', () => {
    const log = ExecutionLogSchema.parse({
      id: 'exec_001',
      flowName: 'approve_order_flow',
      flowVersion: 1,
      status: 'completed',
      trigger: {
        type: 'record_change',
        recordId: 'rec_123',
        object: 'order',
        userId: 'user_456',
        metadata: { source: 'UI' },
      },
      steps: [validStep],
      variables: { approved: true, amount: 5000 },
      startedAt: '2026-02-01T10:00:00Z',
      completedAt: '2026-02-01T10:00:01Z',
      durationMs: 1050,
      runAs: 'user',
      tenantId: 'tenant_abc',
    });
    expect(log.id).toBe('exec_001');
    expect(log.status).toBe('completed');
    expect(log.steps).toHaveLength(1);
    expect(log.variables?.approved).toBe(true);
    expect(log.runAs).toBe('user');
  });

  it('should accept a minimal execution log', () => {
    const log = ExecutionLogSchema.parse({
      id: 'exec_002',
      flowName: 'simple_flow',
      status: 'pending',
      trigger: { type: 'manual' },
      steps: [],
      startedAt: '2026-02-01T10:00:00Z',
    });
    expect(log.flowVersion).toBeUndefined();
    expect(log.completedAt).toBeUndefined();
    expect(log.runAs).toBeUndefined();
  });

  it('should reject missing required fields', () => {
    expect(() => ExecutionLogSchema.parse({
      flowName: 'test_flow',
      status: 'pending',
      trigger: { type: 'manual' },
      steps: [],
      startedAt: '2026-02-01T10:00:00Z',
    })).toThrow(); // missing id

    expect(() => ExecutionLogSchema.parse({
      id: 'exec_003',
      flowName: 'test_flow',
      status: 'pending',
      steps: [],
      startedAt: '2026-02-01T10:00:00Z',
    })).toThrow(); // missing trigger
  });

  describe('a run\'s waitMs (#32284)', () => {
    const resumedScreenRun = {
      id: 'run_screen', flowName: 'collect_details', status: 'completed' as const,
      trigger: { type: 'manual' }, steps: [validStep],
      startedAt: '2026-02-01T10:00:00Z', completedAt: '2026-02-01T10:00:18.691Z',
      durationMs: 18691, waitMs: 18500,
    };

    it('keeps it through a parse beside durationMs, so a client validating the run reads both', () => {
      const log = ExecutionLogSchema.parse(resumedScreenRun);
      expect(log.waitMs).toBe(18500);
      expect(log.durationMs).toBe(18691);
    });

    it('stays absent on a run that carries none, never defaulted to 0', () => {
      const { waitMs: _omitted, ...unrecorded } = resumedScreenRun;
      expect('waitMs' in ExecutionLogSchema.parse(unrecorded)).toBe(false);
    });

    it('refuses a negative or fractional value at its path', () => {
      for (const waitMs of [-1, 1.5]) {
        const res = ExecutionLogSchema.safeParse({ ...resumedScreenRun, waitMs });
        expect(res.success).toBe(false);
        expect(res.error?.issues[0].path).toEqual(['waitMs']);
      }
    });
  });
});

// ==========================================
// Flow Run Summary (#4354)
// ==========================================

describe('FlowRunSummarySchema', () => {
  const brokenSweep = {
    selected: 30,
    acted: 0,
    skipped: 30,
    nodes: [
      { nodeId: 'query', nodeType: 'get_record', status: 'success' as const, runs: 1, failures: 0, skipped: 0, selected: 30 },
      { nodeId: 'nudge', nodeType: 'notify', status: 'skipped' as const, runs: 0, failures: 0, skipped: 30 },
    ],
    gates: [{ nodeId: 'gate', targetNodeId: 'nudge', edgeId: 'b1', label: 'Go', skipped: 30 }],
  };

  it('accepts the shape that separates a broken sweep from an idle one', () => {
    const summary = FlowRunSummarySchema.parse(brokenSweep);
    expect(summary.selected).toBe(30);
    expect(summary.acted).toBe(0);
    expect(summary.gates[0].nodeId).toBe('gate');
  });

  it('leaves selected / acted absent for a node that touches no records', () => {
    const summary = FlowRunSummarySchema.parse({
      selected: 0, acted: 0, skipped: 0, gates: [],
      nodes: [{ nodeId: 'gate', nodeType: 'decision', status: 'success' as const, runs: 1, failures: 0, skipped: 0 }],
    });
    // Absent ≠ 0: "this kind of node reads nothing" is not "it read nothing".
    expect(summary.nodes[0].selected).toBeUndefined();
    expect(summary.nodes[0].acted).toBeUndefined();
  });

  it('rejects negative counts', () => {
    expect(() => FlowRunSummarySchema.parse({ ...brokenSweep, acted: -1 })).toThrow();
  });

  describe('a node row\'s warnings', () => {
    const refusedNotify = {
      nodeId: 'nudge', nodeType: 'notify', status: 'success' as const, runs: 1, failures: 0, skipped: 0,
      selected: 1, acted: 0, warnings: ["notify delivered nothing: channel 'push' (1 delivery): not registered."],
    };

    it('keeps them through a parse, so a client validating the response still reads them', () => {
      const summary = FlowRunSummarySchema.parse({ selected: 1, acted: 0, skipped: 0, gates: [], nodes: [refusedNotify] });
      expect(summary.nodes[0].warnings).toEqual(refusedNotify.warnings);
    });

    it('stays absent on a row that carries none, never defaulted to []', () => {
      const row = FlowRunNodeSummarySchema.parse({ nodeId: 'gate', nodeType: 'decision', status: 'success', runs: 1, failures: 0, skipped: 0 });
      expect('warnings' in row).toBe(false);
    });

    it('refuses a non-string entry at its path', () => {
      const res = FlowRunNodeSummarySchema.safeParse({ ...refusedNotify, warnings: [{ message: 'w' }] });
      expect(res.success).toBe(false);
      expect(res.error?.issues[0].path).toEqual(['warnings', 0]);
    });
  });

  it('carries an uncountable-effect tally distinct from acted', () => {
    // A connector-driven run: `acted: 0` is INCOMPLETE, not zero. The third
    // clause of the broken-sweep FIRST FILTER
    // (`selected > 0 AND acted = 0 AND unmeasured = 0`) is what reads that
    // distinction, which is why the tally is carried separately instead of
    // folded into `acted`. The filter only selects candidates — a healthy
    // idempotent sweep satisfies it too, and the per-node fold discriminates
    // (#12685) — but merging the two would corrupt even the selection.
    const summary = FlowRunSummarySchema.parse({
      selected: 9, acted: 0, skipped: 0, unmeasured: 3,
      nodes: [{ nodeId: 'push', nodeType: 'connector_action', status: 'success' as const, runs: 3, failures: 0, skipped: 0, unmeasured: 3 }],
      gates: [],
    });
    expect(summary.unmeasured).toBe(3);
    expect(summary.nodes[0].unmeasured).toBe(3);
  });

  it('leaves `unmeasured` absent on a run that never tracked it — absent is not zero', () => {
    // A row written before the field existed did not measure uncountable
    // effects at all; defaulting it to 0 would tell an operator "fully
    // measured" about a run nobody measured.
    expect(FlowRunSummarySchema.parse(brokenSweep).unmeasured).toBeUndefined();
  });

  it('carries the contained-failure count a green run hides, folded from `nodes[].failures`', () => {
    // `loop { body: [ try_catch { try, catch } ] }` over five rows, two
    // caught: the run COMPLETED, and `failed` is the only run-level number
    // that says two rows were lost. It is the per-node counter folded — the
    // same `runs`/`failures` a try-region node has always reported — so the
    // run-level count can never disagree with the per-node breakdown.
    const summary = FlowRunSummarySchema.parse({
      selected: 5, acted: 5, skipped: 0, failed: 2,
      nodes: [
        { nodeId: 'charge', nodeType: 'update_record', status: 'failure' as const, runs: 5, failures: 2, skipped: 0, acted: 3 },
        { nodeId: 'flag', nodeType: 'create_record', status: 'success' as const, runs: 2, failures: 0, skipped: 0, acted: 2 },
      ],
      gates: [],
    });
    expect(summary.failed).toBe(2);
    expect(summary.failed).toBe(summary.nodes.reduce((sum, node) => sum + node.failures, 0));
  });

  it('`failed` is the fold INCLUDING what a delegating node rolled up from its child — it answers what the run caused', () => {
    // Parent `loop { subflow(child) }` over five rows; the child COMPLETED on
    // every iteration and contained one failure on the last. The subflow node
    // succeeded five times — `status: success`, its own executions never
    // failed — and carries the rolled-up count on `failures`, exactly as it
    // carries the child's writes on `acted`. The fold then sees it, so the
    // parent no longer reads `failed: 0` while a child lost a row.
    const summary = FlowRunSummarySchema.parse({
      selected: 5, acted: 4, skipped: 0, failed: 1,
      nodes: [
        { nodeId: 'each', nodeType: 'loop', status: 'success' as const, runs: 1, failures: 0, skipped: 0 },
        { nodeId: 'call', nodeType: 'subflow', status: 'success' as const, runs: 5, failures: 1, skipped: 0, selected: 5, acted: 4 },
      ],
      gates: [],
    });
    expect(summary.failed).toBe(1);
    expect(summary.failed).toBe(summary.nodes.reduce((sum, node) => sum + node.failures, 0));
    // Declared shape: a delegating node's status is judged on its OWN
    // executions, so `success` beside `failures: 1` is the contract, not a
    // contradiction.
    const call = summary.nodes.find((node) => node.nodeId === 'call');
    expect(call?.status).toBe('success');
    expect(call?.failures).toBe(1);
  });

  it('the control keeps counting as before: a child that FAILED is the delegating step\'s own failure, counted once', () => {
    // Same parent, but the child FAILED on the last row rather than containing
    // the failure. That is the subflow step's own `status: failure` — one
    // execution failed — and nothing rides up on top of it: the child's own
    // `failed` stays on the child's run row, so the parent reads 1, not 2.
    const summary = FlowRunSummarySchema.parse({
      selected: 5, acted: 4, skipped: 0, failed: 1,
      nodes: [
        { nodeId: 'each', nodeType: 'loop', status: 'success' as const, runs: 1, failures: 0, skipped: 0 },
        { nodeId: 'call', nodeType: 'subflow', status: 'failure' as const, runs: 5, failures: 1, skipped: 0, selected: 5, acted: 4 },
      ],
      gates: [],
    });
    expect(summary.failed).toBe(1);
    expect(summary.failed).toBe(summary.nodes.reduce((sum, node) => sum + node.failures, 0));
  });

  it('declares the roll-up at the point of use — the field describes say so, not only the paragraph above the schema', () => {
    // Triage's explicit failure mode for this card: a reconciliation that
    // leaves `failed`'s own `.describe()` saying the narrow thing. A consumer
    // reads the field's description, so the widened rule has to be there.
    const failedDoc = FlowRunSummarySchema.shape.failed.description ?? '';
    expect(failedDoc).toContain('a fold of `nodes[].failures`');
    expect(failedDoc).toContain('INCLUDING');
    expect(failedDoc).toContain('`subflow`');
    expect(failedDoc).toContain('`map`');
    expect(failedDoc).toContain('what did this run cause');

    const nodeFailuresDoc = FlowRunNodeSummarySchema.shape.failures.description ?? '';
    expect(nodeFailuresDoc).toContain('`metrics.failures`');
    expect(nodeFailuresDoc).toContain('the run-level `failed` is the sum of this across `nodes`');

    const nodeStatusDoc = FlowRunNodeSummarySchema.shape.status.description ?? '';
    expect(nodeStatusDoc).toContain('OWN executions');
    expect(nodeStatusDoc).toContain('`failures > 0`');

    // The mixed case and the departure from `acted` are stated on the total
    // itself, not only on the slot that feeds it.
    expect(failedDoc).toContain('whether or not it also contained failures before it failed');
    expect(failedDoc).toContain('unlike `acted`');
  });

  it('a delegating node\'s `failures` may exceed its `runs` — `runs: 5, failures: 15` is a legal shape, and the describe says so', () => {
    // Five subflow executions whose children each contained three failures:
    // the node ran five times, succeeded five times, and rolled fifteen up.
    // `failures` is no longer only this node's own failed executions.
    const node = FlowRunNodeSummarySchema.parse({
      nodeId: 'call', nodeType: 'subflow', status: 'success' as const, runs: 5, failures: 15, skipped: 0, selected: 5, acted: 5,
    });
    expect(node.failures).toBe(15);
    expect(node.runs).toBe(5);
    const nodeFailuresDoc = FlowRunNodeSummarySchema.shape.failures.description ?? '';
    expect(nodeFailuresDoc).toContain('may therefore exceed `runs`');
    expect(nodeFailuresDoc).toContain('no longer only this node');
  });

  it('leaves `failed` absent on a run that never tracked it — absent is not zero, and is not defaulted', () => {
    // Same convention as `unmeasured`: a run recorded before the field existed
    // did not count contained failures, and a `0` here would tell an operator
    // "nothing failed" about a run nobody measured.
    const summary = FlowRunSummarySchema.parse(brokenSweep);
    expect(summary.failed).toBeUndefined();
    expect(Object.keys(summary)).not.toContain('failed');
  });

  it('rejects a negative or fractional `failed`', () => {
    expect(() => FlowRunSummarySchema.parse({ ...brokenSweep, failed: -1 })).toThrow();
    expect(() => FlowRunSummarySchema.parse({ ...brokenSweep, failed: 1.5 })).toThrow();
  });

  it('rides on an execution log', () => {
    const log = ExecutionLogSchema.parse({
      id: 'exec_004',
      flowName: 'stalled_deal_sweep',
      status: 'completed',
      trigger: { type: 'schedule' },
      steps: [],
      startedAt: '2026-02-01T10:00:00Z',
      summary: brokenSweep,
    });
    expect(log.summary?.acted).toBe(0);
  });

  it('is optional — an un-summarized run is not a run that did nothing', () => {
    const log = ExecutionLogSchema.parse({
      id: 'exec_005',
      flowName: 'legacy_flow',
      status: 'completed',
      trigger: { type: 'schedule' },
      steps: [],
      startedAt: '2026-02-01T10:00:00Z',
    });
    expect(log.summary).toBeUndefined();
  });
});

// ==========================================
// Execution Error
// ==========================================

describe('ExecutionErrorSchema', () => {
  it('should accept a valid error', () => {
    const error = ExecutionErrorSchema.parse({
      id: 'err_001',
      executionId: 'exec_001',
      nodeId: 'http',
      severity: 'error',
      code: 'HTTP_TIMEOUT',
      message: 'Request timed out after 30s',
      stack: 'Error: timeout\n  at ...',
      context: { url: 'https://api.example.com', retries: 3 },
      timestamp: '2026-02-01T10:00:05Z',
      retryable: true,
    });
    expect(error.id).toBe('err_001');
    expect(error.severity).toBe('error');
    expect(error.retryable).toBe(true);
    expect(error.context?.url).toBe('https://api.example.com');
  });

  it('should apply default for retryable', () => {
    const error = ExecutionErrorSchema.parse({
      id: 'err_002',
      executionId: 'exec_001',
      severity: 'critical',
      code: 'FLOW_TERMINATED',
      message: 'Flow terminated unexpectedly',
      timestamp: '2026-02-01T10:00:05Z',
    });
    expect(error.retryable).toBe(false);
  });

  it('should reject missing required fields', () => {
    expect(() => ExecutionErrorSchema.parse({
      id: 'err_003',
      severity: 'error',
      code: 'TEST',
      message: 'Test',
      timestamp: '2026-02-01T10:00:05Z',
    })).toThrow(); // missing executionId

    expect(() => ExecutionErrorSchema.parse({
      id: 'err_004',
      executionId: 'exec_001',
      severity: 'error',
      message: 'Test',
      timestamp: '2026-02-01T10:00:05Z',
    })).toThrow(); // missing code
  });

  it('should accept all valid severity levels', () => {
    const valid = ['warning', 'error', 'critical'];
    valid.forEach((v) => {
      expect(() => ExecutionErrorSeverity.parse(v)).not.toThrow();
    });
  });

  it('should reject invalid severity', () => {
    expect(() => ExecutionErrorSeverity.parse('info')).toThrow();
  });
});

// ==========================================
// Checkpoint
// ==========================================

describe('CheckpointSchema', () => {
  it('should accept a valid checkpoint', () => {
    const cp = CheckpointSchema.parse({
      id: 'cp_001',
      executionId: 'exec_001',
      flowName: 'approval_flow',
      currentNodeId: 'wait_for_approval',
      variables: { orderId: 'ord_123', amount: 5000 },
      completedNodeIds: ['start', 'check_amount'],
      createdAt: '2026-02-01T10:00:00Z',
      expiresAt: '2026-02-08T10:00:00Z',
      reason: 'approval',
    });
    expect(cp.id).toBe('cp_001');
    expect(cp.currentNodeId).toBe('wait_for_approval');
    expect(cp.completedNodeIds).toHaveLength(2);
    expect(cp.reason).toBe('approval');
  });

  it('should accept all valid checkpoint reasons', () => {
    const reasons = ['wait', 'screen_input', 'approval', 'error', 'manual_pause', 'parallel_join', 'boundary_event'];
    reasons.forEach((r) => {
      const cp = CheckpointSchema.parse({
        id: 'cp_test',
        executionId: 'exec_test',
        flowName: 'test_flow',
        currentNodeId: 'node_1',
        variables: {},
        completedNodeIds: [],
        createdAt: '2026-02-01T10:00:00Z',
        reason: r,
      });
      expect(cp.reason).toBe(r);
    });
  });

  it('should reject missing required fields', () => {
    expect(() => CheckpointSchema.parse({
      id: 'cp_002',
      flowName: 'test',
      currentNodeId: 'node_1',
      variables: {},
      completedNodeIds: [],
      createdAt: '2026-02-01T10:00:00Z',
      reason: 'wait',
    })).toThrow(); // missing executionId

    expect(() => CheckpointSchema.parse({
      id: 'cp_003',
      executionId: 'exec_001',
      flowName: 'test',
      currentNodeId: 'node_1',
      variables: {},
      completedNodeIds: [],
      createdAt: '2026-02-01T10:00:00Z',
    })).toThrow(); // missing reason
  });
});

// ==========================================
// Concurrency Policy
// ==========================================

describe('ConcurrencyPolicySchema', () => {
  it('should apply defaults when no fields provided', () => {
    const policy = ConcurrencyPolicySchema.parse({});
    expect(policy.maxConcurrent).toBe(1);
    expect(policy.onConflict).toBe('queue');
    expect(policy.lockScope).toBe('global');
    expect(policy.queueTimeoutMs).toBeUndefined();
  });

  it('should accept all fields explicitly set', () => {
    const policy = ConcurrencyPolicySchema.parse({
      maxConcurrent: 5,
      onConflict: 'reject',
      lockScope: 'per_record',
      queueTimeoutMs: 30000,
    });
    expect(policy.maxConcurrent).toBe(5);
    expect(policy.onConflict).toBe('reject');
    expect(policy.lockScope).toBe('per_record');
    expect(policy.queueTimeoutMs).toBe(30000);
  });

  it('should accept all valid onConflict values', () => {
    const valid = ['queue', 'reject', 'cancel_existing'];
    valid.forEach((v) => {
      expect(() => ConcurrencyPolicySchema.parse({ onConflict: v })).not.toThrow();
    });
  });

  it('should accept all valid lockScope values', () => {
    const valid = ['global', 'per_record', 'per_user'];
    valid.forEach((v) => {
      expect(() => ConcurrencyPolicySchema.parse({ lockScope: v })).not.toThrow();
    });
  });

  it('should reject invalid enum values', () => {
    expect(() => ConcurrencyPolicySchema.parse({ onConflict: 'abort' })).toThrow();
    expect(() => ConcurrencyPolicySchema.parse({ lockScope: 'per_tenant' })).toThrow();
  });

  it('should reject maxConcurrent less than 1', () => {
    expect(() => ConcurrencyPolicySchema.parse({ maxConcurrent: 0 })).toThrow();
  });
});
