// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #29026 — the null-guard gate on a record-triggered flow's start, edge and
// `decision` branch conditions. `validate-null-guards.test.ts` pins the
// decision procedure; this file pins the wiring: which flows, which slots,
// which bare names, and what the start condition proves downstream. The
// ledger row in `validate-null-guards.ts` carries the runtime measurements.

import { describe, it, expect } from 'vitest';

import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { EXPRESSION_INVALID, runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { judgeAuthoredSiteExpression } from './authored-site-expression.js';
import { runStackExpressionPasses, validateStackExpressions } from './validate-expressions.js';

// `budget` and `owner` are optional, as on `showcase_project`; `name` is
// required and `spent` has a default, so neither may ever be flagged.
const project = {
  name: 'showcase_project',
  fields: {
    name: { type: 'text', required: true },
    owner: { type: 'text' },
    health: { type: 'select', options: [{ value: 'green', default: true }, { value: 'red' }] },
    budget: { type: 'currency' },
    spent: { type: 'currency', defaultValue: 0 },
  },
};

type Rec = Record<string, unknown>;

const start = (config: Rec = {}): Rec => ({
  id: 'start',
  type: 'start',
  config: { objectName: 'showcase_project', triggerType: 'record-after-update', ...config },
});

const flow = (overrides: Rec): Rec => ({
  name: 'escalate',
  label: 'Escalate',
  type: 'autolaunched',
  nodes: [start(), { id: 'triage', type: 'decision' }, { id: 'alert', type: 'end' }, { id: 'calm', type: 'end' }],
  edges: [
    { id: 'e1', source: 'start', target: 'triage' },
    { id: 'e2', source: 'triage', target: 'alert', condition: 'budget > 200000' },
    { id: 'e3', source: 'triage', target: 'calm', isDefault: true },
  ],
  ...overrides,
});

/** The null-guard findings alone — other passes judge other things about these flows. */
const nullGuardIssues = (flows: Rec[]) =>
  validateStackExpressions({ objects: [project], flows }).filter((i) => i.message.includes('declares as nullable'));

describe('flow conditions under the null-guard gate (#29026)', () => {
  it('rejects the bare unguarded comparison that failed the showcase escalation run', () => {
    const issues = nullGuardIssues([flow({})]);
    expect(issues).toHaveLength(1);
    const [issue] = issues;
    expect(issue!.severity).toBe('error');
    expect(issue!.where).toContain("edge 'e2'");
    expect(issue!.path).toBe('flows[0].edges[1].condition');
    expect(issue!.message).toContain('`budget`');
    expect(issue!.message).toContain('the flow run fails at this condition');
    expect(issue!.message).toContain("Guard it with '!= null'");
  });

  it('rejects the `record.` spelling too, and accepts either guarded spelling', () => {
    const edges = (condition: string) => [
      { id: 'e1', source: 'start', target: 'triage' },
      { id: 'e2', source: 'triage', target: 'alert', condition },
      { id: 'e3', source: 'triage', target: 'calm', isDefault: true },
    ];
    expect(nullGuardIssues([flow({ edges: edges('record.budget > 200000') })])).toHaveLength(1);
    expect(nullGuardIssues([flow({ edges: edges('record.budget != null && record.budget > 200000') })])).toEqual([]);
    expect(nullGuardIssues([flow({ edges: edges('budget != null && budget > 200000') })])).toEqual([]);
    // `has()` is true on the materialized null, so it is no guard here either.
    const hasOnly = nullGuardIssues([flow({ edges: edges('has(record.budget) && record.budget > 200000') })]);
    expect(hasOnly).toHaveLength(1);
    expect(hasOnly[0]!.message).toContain('`has(record.budget)` does not guard it');
  });

  it('takes no proof from a test on the optional read, on the edge or in the start condition (#44585)', () => {
    const edges = (condition: string) => [
      { id: 'e1', source: 'start', target: 'triage' },
      { id: 'e2', source: 'triage', target: 'alert', condition },
    ];
    const count = (startCondition: string | undefined, edge: string) => nullGuardIssues([flow({
      nodes: [start(startCondition ? { condition: startCondition } : {}), { id: 'triage', type: 'decision' }, { id: 'alert', type: 'end' }],
      edges: edges(edge),
    })]).length;
    expect(count(undefined, '!isBlank(record.?budget) && record.budget > 200000')).toBe(1);
    expect(count(undefined, '!isBlank(record.budget) && record.budget > 200000')).toBe(0);
    expect(count('!isBlank(record.?budget)', 'record.budget > 200000')).toBe(1);
    expect(count('!isBlank(record.budget)', 'record.budget > 200000')).toBe(0);
  });

  it('judges the start condition, and presumes what it proves at every edge downstream', () => {
    const unguardedStart = nullGuardIssues([flow({
      nodes: [start({ condition: 'health == "red" && budget > 100000' }), { id: 'triage', type: 'decision' }, { id: 'alert', type: 'end' }, { id: 'calm', type: 'end' }],
      edges: [{ id: 'e1', source: 'start', target: 'triage' }],
    })]);
    expect(unguardedStart).toHaveLength(1);
    expect(unguardedStart[0]!.where).toContain("node 'start' (start) condition");
    expect(unguardedStart[0]!.path).toBe('flows[0].nodes[0].config.condition');

    // The start condition gates every run, so its guard holds at e2.
    expect(nullGuardIssues([flow({
      nodes: [start({ condition: 'budget != null && budget > 100000' }), { id: 'triage', type: 'decision' }, { id: 'alert', type: 'end' }, { id: 'calm', type: 'end' }],
    })])).toEqual([]);
  });

  it('records the two doors disagreeing on a BARE start guard: the runtime publish gate refuses what `os validate` accepts (#29491)', () => {
    const guardedBy = (condition: string) => flow({
      nodes: [start({ condition }), { id: 'triage', type: 'decision' }, { id: 'alert', type: 'end' }, { id: 'calm', type: 'end' }],
      edges: [
        { id: 'e1', source: 'start', target: 'triage' },
        { id: 'e2', source: 'triage', target: 'alert', condition: 'record.budget > 200000' },
        { id: 'e3', source: 'triage', target: 'calm', isDefault: true },
      ],
    });
    const atRuntimeGate = (f: Rec) =>
      runStackExpressionPasses({ objects: [project], flows: [f] }, { runtimeWriteType: 'flow' })
        .filter((i) => i.message.includes('declares as nullable'));

    // A bare guard: the build door proves `record.budget` from it, the runtime
    // door cannot (its bound set is not provable), so only the runtime refuses.
    const bare = guardedBy('budget != null');
    expect(nullGuardIssues([bare])).toEqual([]);
    const refused = atRuntimeGate(bare);
    expect(refused).toHaveLength(1);
    expect(refused[0]!.where).toContain("edge 'e2'");

    // The `record.` spelling of the same guard is accepted at both doors.
    const spelled = guardedBy('record.budget != null');
    expect(nullGuardIssues([spelled])).toEqual([]);
    expect(atRuntimeGate(spelled)).toEqual([]);
  });

  it('judges a `decision` branch expression', () => {
    const issues = nullGuardIssues([flow({
      nodes: [
        start(),
        { id: 'triage', type: 'decision', config: { conditions: [{ label: 'critical', expression: 'record.budget > 200000' }, { label: 'normal', expression: 'true' }] } },
        { id: 'alert', type: 'end' },
        { id: 'calm', type: 'end' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'triage' }],
    })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.where).toContain('conditions[0].expression');
  });

  it('judges an edge inside a container region', () => {
    const issues = nullGuardIssues([flow({
      nodes: [
        start(),
        {
          id: 'fan',
          type: 'parallel',
          config: {
            branches: [{
              name: 'Owner',
              nodes: [{ id: 'gate', type: 'decision' }, { id: 'ping', type: 'end' }],
              edges: [{ id: 'b1', source: 'gate', target: 'ping', condition: 'record.budget * 2 > 10' }],
            }],
          },
        },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'fan' }],
    })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.where).toContain("edge 'b1'");
  });

  it('leaves a flow with no record trigger alone: nothing makes its record total', () => {
    const noTrigger = flow({ nodes: [{ id: 'start', type: 'start', config: { objectName: 'showcase_project' } }, { id: 'triage', type: 'decision' }, { id: 'alert', type: 'end' }, { id: 'calm', type: 'end' }] });
    expect(nullGuardIssues([noTrigger])).toEqual([]);
    const api = flow({ type: 'api', nodes: [{ id: 'start', type: 'start', config: { objectName: 'showcase_project', triggerType: 'api' } }, { id: 'triage', type: 'decision' }, { id: 'alert', type: 'end' }, { id: 'calm', type: 'end' }] });
    expect(nullGuardIssues([api])).toEqual([]);
  });

  it('leaves a bare name a declared variable holds alone — the variable wins — and still judges `record.`', () => {
    const variables = [{ name: 'budget', type: 'number', defaultValue: 5 }];
    expect(nullGuardIssues([flow({ variables })])).toEqual([]);
    const issues = nullGuardIssues([flow({
      variables,
      edges: [
        { id: 'e1', source: 'start', target: 'triage' },
        { id: 'e2', source: 'triage', target: 'alert', condition: 'record.budget > 200000' },
        { id: 'e3', source: 'triage', target: 'calm', isDefault: true },
      ],
    })]);
    expect(issues).toHaveLength(1);
  });

  it('leaves bare names alone on a flow whose nodes can bind names nobody declared', () => {
    const withScript = (condition: string) => flow({
      nodes: [start(), { id: 'calc', type: 'script', config: { function: 'calc' } }, { id: 'triage', type: 'decision' }, { id: 'alert', type: 'end' }, { id: 'calm', type: 'end' }],
      edges: [
        { id: 'e0', source: 'start', target: 'calc' },
        { id: 'e1', source: 'calc', target: 'triage' },
        { id: 'e2', source: 'triage', target: 'alert', condition },
        { id: 'e3', source: 'triage', target: 'calm', isDefault: true },
      ],
    });
    expect(nullGuardIssues([withScript('budget > 200000')])).toEqual([]);
    expect(nullGuardIssues([withScript('record.budget > 200000')])).toHaveLength(1);
  });

  it('does not judge an inert `config.condition` on a non-start node', () => {
    expect(nullGuardIssues([flow({
      nodes: [start(), { id: 'triage', type: 'decision', config: { condition: 'record.budget > 1' } }, { id: 'alert', type: 'end' }, { id: 'calm', type: 'end' }],
      edges: [{ id: 'e1', source: 'start', target: 'triage' }],
    })])).toEqual([]);
  });

  it('treats a `count` / `sum` roll-up as always valued, and a `max` one as nullable', () => {
    // Zero children is zero for `count` / `sum` (objectql's
    // `summaryEmptySetValue`); `min` / `max` / `avg` over no rows is `null`.
    const report = {
      name: 'expense_report',
      fields: {
        status: { type: 'select', options: [{ value: 'draft', default: true }, { value: 'submitted' }] },
        total_amount: { type: 'summary', summaryOperations: { object: 'expense_line', field: 'amount', function: 'sum' } },
        line_count: { type: 'summary', summaryOperations: { object: 'expense_line', function: 'count' } },
        largest_line: { type: 'summary', summaryOperations: { object: 'expense_line', field: 'amount', function: 'max' } },
      },
    };
    const quorum = (condition: string): Rec => ({
      name: 'quorum',
      label: 'Quorum',
      type: 'autolaunched',
      nodes: [{ id: 'start', type: 'start', config: { objectName: 'expense_report', triggerType: 'record-after-update', condition } }, { id: 'end', type: 'end' }],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    });
    const judge = (condition: string) =>
      validateStackExpressions({ objects: [report], flows: [quorum(condition)] })
        .filter((i) => i.message.includes('declares as nullable'));
    expect(judge('status == "submitted" && total_amount >= 5000 && line_count > 1')).toEqual([]);
    expect(judge('largest_line > 1000').map((i) => i.message)).toEqual([expect.stringContaining('`largest_line`')]);
  });

  it('never flags a non-nullable field', () => {
    expect(nullGuardIssues([flow({
      edges: [{ id: 'e1', source: 'start', target: 'triage' }, { id: 'e2', source: 'triage', target: 'alert', condition: 'spent > 5 && size(name) > 1' }],
    })])).toEqual([]);
  });
});

// #33246 — the runtime publish door hands the rules every object as the
// registry SERVES it: the system columns the registry injects (`created_at`,
// `updated_at`, `owner_id`, …) are declared fields there, `required: false`
// with no default. The platform stamps two of them (`created_at`,
// `updated_at`) on every stored row, so the door's null-guard gate leaves out
// what a stored row cannot fault on for a null: an ordering comparison (`<`,
// `<=`, `>`, `>=`), and since #41981 a `+` or a `-`, on the CURRENT row's
// column (bare in a flow, or `record.`), in a record-triggered flow or in a
// hook whose every event reads a stamped stored row. Everything else keeps
// its verdict: a unary minus over either column, a `previous.` read (null on
// an insert), a `beforeInsert` hook (it can run before the stamp), a read-event
// hook (no record), and the other injected columns, which can hold null on a
// stored row. The type verdicts on an injected column are untouched: the door
// keeps the served types.
// #33435 — `os build` reads the objects as authored, with no injected column
// declared, and used to leave every one of them out of the null-guard gate, so
// it accepted what the door refused. The flow and hook condition sites now
// judge the injected columns the authored object does not declare as the door
// judges them over the served object: the six a stored row can hold null in
// at every site, and `created_at` / `updated_at` at a `beforeInsert` hook only.
describe('a flow or hook condition over an injected system column is judged by what a stored row holds, at the publish door and at os build alike (#33246, #33435)', () => {
  /** The trigger object as authored; `sharingModel` keeps `security-owd-unset` quiet. */
  const account = {
    name: 'crm_account',
    label: 'Account',
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } },
  };
  /** The same object as the registry serves it to the door. */
  const served = applyInjectedSystemColumns(account);

  /** A record-triggered flow with the condition at one of the three slots the gate judges. */
  const flowAt = (slot: 'start' | 'edge' | 'branch', condition: string, objectName = 'crm_account', triggerType = 'record-after-update'): Rec => ({
    name: `at_${slot}`,
    label: 'Probe',
    type: 'autolaunched',
    nodes: [
      {
        id: 'start', type: 'start', label: 'Start',
        config: { objectName, triggerType, ...(slot === 'start' ? { condition } : {}) },
      },
      {
        id: 'triage', type: 'decision', label: 'Triage',
        ...(slot === 'branch' ? { config: { conditions: [{ label: 'hit', expression: condition }, { label: 'rest', expression: 'true' }] } } : {}),
      },
      { id: 'alert', type: 'end', label: 'Alert' },
      { id: 'calm', type: 'end', label: 'Calm' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'triage' },
      { id: 'e2', source: 'triage', target: 'alert', ...(slot === 'branch' ? { label: 'hit' } : slot === 'edge' ? { condition } : {}) },
      { id: 'e3', source: 'triage', target: 'calm', ...(slot === 'branch' ? { label: 'rest' } : { isDefault: true }) },
    ],
  });
  const hookOn = (object: string | string[], condition: string): Rec => ({
    name: 'probe_hook', object, events: ['beforeUpdate'], condition, body: { language: 'js', source: 'return;' },
  });

  type Write = { type: 'flow' | 'hook'; item: Rec; collection: 'flows' | 'hooks' };
  /** Every site kind the gate judges: three flow slots, a hook on one object and on a list. */
  const writes = (condition: string, objectName = 'crm_account'): Write[] => [
    ...(['start', 'edge', 'branch'] as const).map((slot): Write => ({ type: 'flow', item: flowAt(slot, condition, objectName), collection: 'flows' })),
    { type: 'hook', item: hookOn(objectName, condition), collection: 'hooks' },
    { type: 'hook', item: hookOn([objectName], condition), collection: 'hooks' },
  ];
  const label = (w: Write, condition: string) => `${w.type} ${String(w.item.name)}: ${condition}`;
  const shape = (f: { rule: string; where: string; path?: string; message: string }) =>
    ({ rule: f.rule, where: f.where, path: f.path, message: f.message });
  /** The door's expression findings on the write, over the given objects as served. */
  const atDoor = ({ type, item }: Write, objects: unknown[] = [served]) => {
    const { errors, advisories } = runRuntimeAuthoringRules({ type, item, context: { objects } });
    return [...errors, ...advisories].filter((f) => f.rule === EXPRESSION_INVALID).map(shape);
  };
  /** `os build`'s expression findings on the same item, over the object as authored. */
  const atBuild = ({ item, collection }: Write, objects: unknown[] = [account]) => {
    const stack = { objects, [collection]: [item] };
    return runAuthoringRules('build', { normalized: stack, parsed: stack })
      .filter((f) => f.rule === EXPRESSION_INVALID).map(shape);
  };
  const nullGuardOn = (column: string) => (f: { message: string }) =>
    f.message.includes(`\`record.${column}\``) && f.message.includes('declares as nullable');

  it('serves the trigger object with the injected columns declared, nullable by the field\'s own keys', () => {
    expect(Object.keys(served.fields)).toEqual(expect.arrayContaining([
      'created_at', 'updated_at', 'owner_id', 'created_by', 'updated_by', 'queue',
    ]));
  });

  it('⭐ LIT — an unguarded ordering over `created_at` / `updated_at` publishes at every flow slot and at a hook, as the build accepts it', () => {
    for (const condition of [
      "record.created_at > timestamp('2025-01-01T00:00:00Z')",
      'record.updated_at > record.created_at',
    ]) {
      for (const write of writes(condition)) {
        expect(atDoor(write), label(write, condition)).toEqual([]);
        expect(atBuild(write), label(write, condition)).toEqual([]);
      }
    }
  });

  it('⭐ LIT — on a synced object an unguarded ordering over each `_sync_` provenance column is refused at every flow slot and at a hook, at both doors (#41005)', () => {
    // Measured on the engine: a hook `condition` on a row a system-context
    // write created (not the pull) read all six `_sync_` columns as `null`,
    // on every insert and update event; on the pull's own writes
    // `_sync_deleted_at` was `null` on every one, and `_sync_run_id` where no
    // ledger keeps the run. So none of the six is left out at these sites.
    const synced = { ...account, name: 'crm_synced_account', managedBy: 'synced' };
    for (const [column, condition] of [
      ['_sync_source', "record._sync_source > 'a'"],
      ['_sync_external_id', "record._sync_external_id > 'a'"],
      ['_sync_pulled_at', "record._sync_pulled_at > timestamp('2025-01-01T00:00:00Z')"],
      ['_sync_run_id', "record._sync_run_id > 'a'"],
      ['_sync_deleted_at', "record._sync_deleted_at > timestamp('2025-01-01T00:00:00Z')"],
      ['_sync_source_package', "record._sync_source_package > 'a'"],
    ] as const) {
      for (const write of writes(condition, 'crm_synced_account')) {
        expect(atBuild(write, [synced]).filter(nullGuardOn(column)), label(write, condition)).toHaveLength(1);
        expect(atDoor(write, [applyInjectedSystemColumns(synced)]).filter(nullGuardOn(column)), label(write, condition)).toHaveLength(1);
      }
    }
  });

  it('⭐ LIT — an unguarded ordering over an injected column a stored row can hold null in is still refused at the door', () => {
    for (const column of ['owner_id', 'created_by', 'updated_by', 'queue']) {
      const condition = `record.${column} > 'a'`;
      for (const write of writes(condition)) {
        const door = atDoor(write);
        expect(door, label(write, condition)).toHaveLength(1);
        expect(door.filter(nullGuardOn(column)), label(write, condition)).toHaveLength(1);
      }
    }
  });

  it('⭐ LIT — the door keeps its type verdict on an injected column: date arithmetic on `created_at` is refused at a hook, a flow and an action', () => {
    // A hook reads `record.`; a record-triggered flow binds the trigger
    // record's fields as bare names, and the type verdict reads that spelling.
    const cases: Array<[label: string, type: 'flow' | 'hook' | 'action', item: Rec]> = [
      ['hook', 'hook', hookOn('crm_account', 'record.created_at + 1 > 0')],
      ['hook', 'hook', hookOn('crm_account', "record.updated_at - record.created_at > duration('1h')")],
      ['flow start', 'flow', flowAt('start', 'created_at + 1 > 0')],
      ['flow edge', 'flow', flowAt('edge', 'created_at + 1 > 0')],
      ['action', 'action', { name: 'touch', label: 'Touch', objectName: 'crm_account', type: 'script', visible: 'record.created_at + 1 > 0', body: { language: 'js', source: 'return;' } }],
    ];
    for (const [where, type, item] of cases) {
      const { errors } = runRuntimeAuthoringRules({ type, item, context: { objects: [served] } });
      const refused = errors.filter((f) => f.rule === EXPRESSION_INVALID);
      expect(refused.map((f) => f.message).join(' | '), where).toContain('date arithmetic');
    }
  });

  // #41981 — the row cannot hold null in either column, so `+` and `-` over
  // them get no null guard, and the type verdict alone says whether the
  // operation has an overload. Measured on an `afterUpdate` hook over sqlite
  // (real `ObjectQLPlugin`): a timestamp minus `record.created_at`, compared
  // with a duration, evaluates; one stored text minus another, a number or a
  // duration added to it, `*`, `/`, `%` and a unary minus fault on every row.
  describe('`+` and `-` over the current row\'s `created_at` / `updated_at` need no null guard (#41981)', () => {
    const isNullGuard = (f: { message: string }) => f.message.includes('declares as nullable');
    const EVALUATES = [
      "now() - record.created_at > duration('1h')",
      "record.updated_at - now() < duration('1h')",
      "today() - record.created_at > duration('72h')",
      "datetime(record.updated_at) - record.created_at > duration('1h')",
      "'made ' + record.created_at != 'made'",
    ];
    const FAULTS = [
      "record.updated_at - record.created_at > duration('1h')",
      "record.created_at + duration('1h') < now()",
      'record.created_at + 1 > 0',
      'record.updated_at - 1 > 0',
    ];

    it('⭐ LIT — a span the runtime computes is accepted at both doors, at every flow slot and at a hook', () => {
      for (const condition of EVALUATES) {
        for (const write of writes(condition)) {
          expect(atBuild(write), label(write, condition)).toEqual([]);
          expect(atDoor(write), label(write, condition)).toEqual([]);
        }
      }
    });

    it('⭐ LIT — arithmetic the stored text has no overload for stays refused at both doors, as date arithmetic and not for a null', () => {
      for (const condition of FAULTS) {
        for (const write of writes(condition)) {
          const door = atDoor(write);
          expect(door, label(write, condition)).toHaveLength(1);
          expect(door[0]!.message, label(write, condition)).toContain('date arithmetic');
          expect(door.filter(isNullGuard), label(write, condition)).toEqual([]);
          expect(atBuild(write), label(write, condition)).toEqual(door);
        }
      }
    });

    it('⭐ CONTROL — a unary minus keeps the null guard, the one verdict that refuses it, beside a subtraction of the same column too', () => {
      for (const condition of [
        '-record.created_at > 1',
        "now() - record.created_at > duration('1h') && -record.created_at > 1",
      ]) {
        for (const write of writes(condition)) {
          const door = atDoor(write);
          expect(door.filter(nullGuardOn('created_at')), label(write, condition)).toHaveLength(1);
          expect(atBuild(write), label(write, condition)).toEqual(door);
        }
      }
    });

    it('⭐ CONTROL — `previous.` arithmetic is still refused at both doors: `previous` is null on an insert', () => {
      const condition = "now() - previous.created_at > duration('1h')";
      for (const write of writes(condition)) {
        const door = atDoor(write);
        expect(door.filter((f) => isNullGuard(f) && f.message.includes('`previous.created_at`')), label(write, condition)).toHaveLength(1);
        expect(atBuild(write), label(write, condition)).toEqual(door);
      }
    });

    it('⭐ CONTROL — a row with no stamp is still refused at both doors: a `beforeInsert` hook below priority 10, and an object the platform provisions no storage for', () => {
      const condition = "now() - record.created_at > duration('1h')";
      const early: Write = { type: 'hook', item: { ...hookOn('crm_account', condition), events: ['beforeInsert'], priority: 5 }, collection: 'hooks' };
      expect(atDoor(early).filter(nullGuardOn('created_at'))).toHaveLength(1);
      expect(atBuild(early)).toEqual(atDoor(early));

      const external = { ...account, external: { datasource: 'remote', remoteName: 'ACCOUNT' } };
      for (const write of writes(condition)) {
        const door = atDoor(write, [applyInjectedSystemColumns(external)]).filter(isNullGuard);
        expect(door.filter(nullGuardOn('created_at')), label(write, condition)).toHaveLength(1);
        expect(atBuild(write, [external]).filter(isNullGuard), label(write, condition)).toEqual(door);
      }
    });

    it('⭐ CONTROL — an injected column a stored row can hold null in keeps the guard in arithmetic', () => {
      const condition = "record.owner_id + 'x' != 'y'";
      for (const write of writes(condition)) {
        const door = atDoor(write);
        expect(door.filter(nullGuardOn('owner_id')), label(write, condition)).toHaveLength(1);
        expect(atBuild(write), label(write, condition)).toEqual(door);
      }
    });
  });

  it('⭐ LIT — a hook whose events include `beforeInsert` below priority 10 is still judged on `created_at` / `updated_at`: it runs before the stamp', () => {
    const condition = "record.created_at > timestamp('2025-01-01T00:00:00Z')";
    for (const events of [['beforeInsert'], ['beforeInsert', 'beforeUpdate']]) {
      for (const object of ['crm_account', ['crm_account']]) {
        const write: Write = { type: 'hook', item: { ...hookOn(object, condition), events, priority: 5 }, collection: 'hooks' };
        expect(atDoor(write).filter(nullGuardOn('created_at')), `${events.join(',')}: ${condition}`).toHaveLength(1);
      }
    }
    // The same condition on an `afterInsert` hook: the row is stamped by then.
    // [#45882] A restored row was stamped when it was first stored.
    for (const events of [['afterInsert'], ['beforeRestore', 'afterRestore']]) {
      const after: Write = { type: 'hook', item: { ...hookOn('crm_account', condition), events }, collection: 'hooks' };
      expect(atDoor(after), events.join(',')).toEqual([]);
    }
  });

  it('⭐ LIT — an ordering over `previous.updated_at` is still refused: `previous` is null on an insert', () => {
    const condition = 'record.updated_at > previous.updated_at';
    const cases: Write[] = [
      { type: 'hook', item: { ...hookOn('crm_account', condition), events: ['afterInsert'] }, collection: 'hooks' },
      { type: 'flow', item: flowAt('start', condition, 'crm_account', 'record-after-create'), collection: 'flows' },
    ];
    for (const write of cases) {
      const door = atDoor(write);
      // Only the `previous.` read: the current row's `record.updated_at` is stamped.
      expect(door, label(write, condition)).toHaveLength(1);
      expect(door[0]!.message, label(write, condition)).toContain('`previous.updated_at`');
      expect(door[0]!.message, label(write, condition)).toContain('previous != null && previous.updated_at != null');
    }
  });

  it('⭐ LIT — a hook on a read event alone refuses the `created_at` read with the read-event finding, not a null guard: a read carries no record (#33529)', () => {
    const condition = "record.created_at > timestamp('2025-01-01T00:00:00Z')";
    for (const events of [['beforeFind'], ['afterFind']]) {
      const write: Write = { type: 'hook', item: { ...hookOn('crm_account', condition), events }, collection: 'hooks' };
      const door = atDoor(write);
      expect(door, `${events.join(',')}: ${condition}`).toHaveLength(1);
      expect(door[0]!.message, `${events.join(',')}: ${condition}`).toContain('the condition reads `record.created_at`');
      expect(door.filter(nullGuardOn('created_at')), `${events.join(',')}: ${condition}`).toEqual([]);
    }
  });

  it('⭐ LIT — a hook on a read AND a write event is still judged on `created_at`, beside the read-event finding', () => {
    const condition = "record.created_at > timestamp('2025-01-01T00:00:00Z')";
    const write: Write = { type: 'hook', item: { ...hookOn('crm_account', condition), events: ['afterFind', 'afterUpdate'] }, collection: 'hooks' };
    const door = atDoor(write);
    expect(door.filter(nullGuardOn('created_at')), condition).toHaveLength(1);
    expect(door.filter((f) => f.message.includes('the condition reads `record.created_at`')), condition).toHaveLength(1);
  });

  it('⭐ CONTROL — `created_at` stays judged where it is not the platform\'s own definition on platform-provisioned storage: an author\'s own declaration, an `external` object', () => {
    const condition = "record.created_at > timestamp('2025-01-01T00:00:00Z')";
    // The author's own column (its own label): the stamp still writes it by
    // name, but the build judges a declared field, and the door gives the
    // build's verdict on it.
    const declared = { ...account, fields: { ...account.fields, created_at: { type: 'datetime', label: 'Opened' } } };
    for (const write of writes(condition)) {
      const door = atDoor(write, [applyInjectedSystemColumns(declared)]);
      expect(door.filter(nullGuardOn('created_at')), label(write, condition)).toHaveLength(1);
      expect(door, label(write, condition)).toEqual(atBuild(write, [declared]));
    }
    // An `external` object: the remote system owns the stored row, so the platform's stamp is no warrant.
    const remote = { ...account, name: 'crm_remote', external: { connector: 'erp', remoteName: 'accounts' } };
    for (const write of writes(condition, 'crm_remote')) {
      expect(atDoor(write, [applyInjectedSystemColumns(remote)]).filter(nullGuardOn('created_at')), label(write, condition)).toHaveLength(1);
    }
  });

  /** The five injected columns a stored row can hold null in. */
  const NULLABLE_INJECTED = ['owner_id', 'created_by', 'updated_by', 'queue', 'organization_id'];

  it('⭐ LIT — os build refuses an unguarded ordering over each injected column a stored row can hold null in, with the door\'s finding, at every flow slot and at a hook', () => {
    for (const column of NULLABLE_INJECTED) {
      const condition = `record.${column} > 'a'`;
      for (const write of writes(condition)) {
        const build = atBuild(write);
        expect(build, label(write, condition)).toHaveLength(1);
        expect(build.filter(nullGuardOn(column)), label(write, condition)).toHaveLength(1);
        expect(build, label(write, condition)).toEqual(atDoor(write));
      }
    }
  });

  it('⭐ LIT — os build judges a flow\'s bare spelling of an injected column as it judges a declared nullable field\'s', () => {
    // The door's per-write snapshot judges no bare name, a declared field's
    // included (the CONTROL leg), so the build is the one reader here.
    for (const [condition, column] of [["owner_id > 'a'", 'owner_id'], ['amount > 0', 'amount']] as const) {
      const write: Write = { type: 'flow', item: flowAt('start', condition), collection: 'flows' };
      const build = atBuild(write);
      expect(build, condition).toHaveLength(1);
      expect(build[0]!.message, condition).toContain(`applies \`>\` to \`${column}\``);
      expect(atDoor(write), condition).toEqual([]);
    }
  });

  // One case per ownership tier, not one case looping the three: each tier is
  // 30 build runs and 30 door runs (six columns × five sites), the cost of the
  // un-tiered build case above. Folded into one case, the three tiers ran
  // about 0.65 s on an idle box and 5.26 s under a full CI run, over the 5 s
  // per-case cap. Every tier, column, site and assertion is still checked.
  for (const ownership of ['business_unit', 'org', 'none'] as const) {
    it(`⭐ LIT — on the \`${ownership}\` ownership tier os build judges exactly the injected columns the tier carries, as the door does`, () => {
      const tiered = { ...account, ownership };
      const servedTier = applyInjectedSystemColumns(tiered);
      for (const column of NULLABLE_INJECTED) {
        const condition = `record.${column} > 'a'`;
        for (const write of writes(condition)) {
          const build = atBuild(write, [tiered]);
          expect(build.filter(nullGuardOn(column)).length, `${ownership} · ${label(write, condition)}`)
            .toBe(column in servedTier.fields ? 1 : 0);
          expect(build, `${ownership} · ${label(write, condition)}`).toEqual(atDoor(write, [servedTier]));
        }
      }
    });
  }

  it('⭐ LIT — os build refuses an ordering over `created_at` / `updated_at` at a `beforeInsert` hook below priority 10, and only there, as the door does', () => {
    for (const condition of [
      "record.created_at > timestamp('2025-01-01T00:00:00Z')",
      'record.updated_at > record.created_at',
    ]) {
      for (const events of [['beforeInsert'], ['beforeInsert', 'beforeUpdate']]) {
        for (const object of ['crm_account', ['crm_account']]) {
          const write: Write = { type: 'hook', item: { ...hookOn(object, condition), events, priority: 5 }, collection: 'hooks' };
          expect(atBuild(write).filter((f) => f.message.includes('declares as nullable')).length, `${events.join(',')}: ${condition}`)
            .toBeGreaterThan(0);
          expect(atBuild(write), `${events.join(',')}: ${condition}`).toEqual(atDoor(write));
        }
      }
      // A hook on a stamped stored row, and every flow slot: the build accepts, as the door does.
      for (const write of [
        ...writes(condition),
        { type: 'hook', item: { ...hookOn('crm_account', condition), events: ['afterInsert'] }, collection: 'hooks' } as Write,
      ]) {
        expect(atBuild(write), label(write, condition)).toEqual([]);
        expect(atDoor(write), label(write, condition)).toEqual([]);
      }
    }
  });

  // #34194 — hooks run in ascending `priority` and the stamp
  // (`sys_stamp_audit_insert`) sits at 10, so only a `beforeInsert` hook below
  // 10 reads `created_at` / `updated_at` as null. Reading on the engine's
  // insert path (real `ObjectQLPlugin`, the hook binder; member, system and
  // context-less writes alike): a condition at priority 1, 5 or 9 read both
  // null, at 10, 11, 50, 100 or none read the stamped values. At 10 the tie
  // keeps registration order, and the stamp is registered in
  // `ObjectQLPlugin.start`, before any package's hooks are bound: a hook at 10
  // runs after it, so it is judged as a stamped row.
  describe('a `beforeInsert` hook is judged on `created_at` / `updated_at` by its priority (#34194)', () => {
    const ordering = "record.created_at > timestamp('2025-01-01T00:00:00Z')";
    const isNullGuard = (f: { message: string }) => f.message.includes('declares as nullable');
    const beforeInsertAt = (priority: number | undefined, condition = ordering): Write => ({
      type: 'hook',
      item: { ...hookOn('crm_account', condition), events: ['beforeInsert'], ...(priority === undefined ? {} : { priority }) },
      collection: 'hooks',
    });

    it('⭐ LIT — priority 5 runs before the stamp: refused at the build and at the door', () => {
      const write = beforeInsertAt(5);
      expect(atBuild(write).filter(nullGuardOn('created_at'))).toHaveLength(1);
      expect(atBuild(write)).toEqual(atDoor(write));
    });

    it('⭐ LIT — the default priority (100, none declared) runs after the stamp: accepted at the build and at the door', () => {
      for (const priority of [undefined, 100]) {
        const write = beforeInsertAt(priority);
        expect(atBuild(write), `priority ${String(priority)}`).toEqual([]);
        expect(atDoor(write), `priority ${String(priority)}`).toEqual([]);
      }
    });

    it('⭐ LIT — priority 10, the stamp\'s own: the hook is bound after the stamp and reads it stamped, so it is accepted at both doors; 9 is refused', () => {
      expect(atBuild(beforeInsertAt(10))).toEqual([]);
      expect(atDoor(beforeInsertAt(10))).toEqual([]);
      expect(atBuild(beforeInsertAt(9)).filter(nullGuardOn('created_at'))).toHaveLength(1);
      expect(atDoor(beforeInsertAt(9)).filter(nullGuardOn('created_at'))).toHaveLength(1);
    });

    it('⭐ LIT — a subtraction from a timestamp follows the same priority: refused at 5 and 9, accepted at 10 and by default (#41981)', () => {
      const span = "now() - record.created_at > duration('1h')";
      for (const priority of [5, 9]) {
        const write = beforeInsertAt(priority, span);
        expect(atDoor(write).filter(nullGuardOn('created_at')), `priority ${priority}`).toHaveLength(1);
        expect(atBuild(write), `priority ${priority}`).toEqual(atDoor(write));
      }
      for (const priority of [undefined, 10]) {
        expect(atBuild(beforeInsertAt(priority, span)), `priority ${String(priority)}`).toEqual([]);
        expect(atDoor(beforeInsertAt(priority, span)), `priority ${String(priority)}`).toEqual([]);
      }
    });

    it('⭐ LIT — a hook that also lists `beforeInsert` with `beforeUpdate` at the default priority is accepted: every event reads a stamped row', () => {
      const write: Write = { ...beforeInsertAt(undefined), item: { ...beforeInsertAt(undefined).item, events: ['beforeInsert', 'beforeUpdate'] } };
      expect(atBuild(write)).toEqual([]);
      expect(atDoor(write)).toEqual([]);
    });

    it('⭐ CONTROL — after the stamp a `previous.` read (null on an insert) and the other injected columns keep their verdict, the same at the build as at the door', () => {
      for (const [condition, column] of [
        ['record.updated_at > previous.updated_at', undefined],
        ["now() - previous.created_at > duration('1h')", undefined],
        ["record.owner_id > 'a'", 'owner_id'],
      ] as const) {
        for (const priority of [undefined, 10]) {
          const write = beforeInsertAt(priority, condition);
          const door = atDoor(write).filter(isNullGuard);
          expect(door.length, `${condition} @ ${String(priority)}`).toBeGreaterThan(0);
          if (column) expect(door.filter(nullGuardOn(column)).length, condition).toBeGreaterThan(0);
          expect(atBuild(write).filter(isNullGuard), `${condition} @ ${String(priority)}`).toEqual(door);
        }
      }
    });

    it('⭐ CONTROL — on an object the platform provisions no storage for there is no stamp: refused at every priority, at the build as at the door', () => {
      const external = { ...account, external: { datasource: 'remote', remoteName: 'ACCOUNT' } };
      for (const priority of [5, undefined]) {
        const write = beforeInsertAt(priority);
        const door = atDoor(write, [applyInjectedSystemColumns(external)]).filter(isNullGuard);
        expect(door.filter(nullGuardOn('created_at')), `priority ${String(priority)}`).toHaveLength(1);
        expect(atBuild(write, [external]).filter(isNullGuard), `priority ${String(priority)}`).toEqual(door);
      }
    });
  });

  // #41856 — `os build` left `created_at` / `updated_at` out of every flow and
  // hook site but a `beforeInsert` hook, while the door judges both over the
  // served object everywhere and leaves out only what a stamped row cannot be
  // null in (#33246, #41981). So a `previous.` read was accepted at the build
  // and refused at publish, on an after-stamp hook and on a record-triggered
  // flow alike.
  describe('`created_at` / `updated_at` at an after-stamp hook and a record-triggered flow: os build gives the door\'s null-guard verdict (#41856)', () => {
    const isNullGuard = (f: { message: string }) => f.message.includes('declares as nullable');
    const ARITHMETIC = "now() - previous.created_at > duration('1h')";
    const PREVIOUS = "previous.created_at > timestamp('2025-01-01T00:00:00Z')";
    const AFTER_STAMP_EVENTS = [['afterInsert'], ['afterUpdate'], ['afterDelete'], ['beforeUpdate'], ['beforeDelete'], ['beforeRestore'], ['afterRestore'], ['afterInsert', 'afterUpdate']];
    const hookWrites = (condition: string, events: string[]): Write[] => (['crm_account', ['crm_account']] as const).map((object) => ({
      type: 'hook', item: { ...hookOn(object as string | string[], condition), events }, collection: 'hooks',
    }));
    const FLOW_TRIGGERS = ['record-after-create', 'record-after-update', 'record-after-delete'];
    const flowWrites = (condition: string, triggers = FLOW_TRIGGERS): Write[] => triggers.flatMap((triggerType) =>
      (['start', 'edge', 'branch'] as const).map((slot): Write => ({ type: 'flow', item: flowAt(slot, condition, 'crm_account', triggerType), collection: 'flows' })));
    /** The same null-guard findings at both doors, and at least one: refused at the build as at the door. */
    const expectBuildRefusesAsDoor = (write: Write, condition: string, column: string) => {
      const door = atDoor(write).filter(isNullGuard);
      expect(door.filter((f) => f.message.includes(`\`${column}\``)).length, label(write, condition)).toBeGreaterThan(0);
      expect(atBuild(write).filter(isNullGuard), label(write, condition)).toEqual(door);
    };

    it('⭐ LIT — arithmetic on `previous.created_at` is refused at the build as at the door, on every after-stamp hook event', () => {
      for (const events of AFTER_STAMP_EVENTS) {
        for (const write of hookWrites(ARITHMETIC, events)) expectBuildRefusesAsDoor(write, ARITHMETIC, 'previous.created_at');
      }
    });

    it('⭐ LIT — a `previous.created_at` ordering is refused at the build as at the door, on every after-stamp hook event', () => {
      for (const events of AFTER_STAMP_EVENTS) {
        for (const write of hookWrites(PREVIOUS, events)) expectBuildRefusesAsDoor(write, PREVIOUS, 'previous.created_at');
      }
    });

    it('⭐ LIT — the same two conditions are refused at the build as at the door at every slot of a record-triggered flow', () => {
      for (const write of flowWrites(ARITHMETIC)) expectBuildRefusesAsDoor(write, ARITHMETIC, 'previous.created_at');
      for (const write of flowWrites(PREVIOUS)) expectBuildRefusesAsDoor(write, PREVIOUS, 'previous.created_at');
    });

    it('⭐ LIT — a hook on a read and a write event keeps the ordering verdict at the build as at the door: not every event reads a stamped row', () => {
      const condition = "record.created_at > timestamp('2025-01-01T00:00:00Z')";
      for (const write of hookWrites(condition, ['afterFind', 'afterUpdate'])) expectBuildRefusesAsDoor(write, condition, 'record.created_at');
    });

    // An ordering or a span over the current row's column, and a guarded
    // `previous.` read. One row per condition and site, each with a time limit
    // of its own. Every `atBuild` runs the whole build rule list, which reads the
    // liveness ledger from disk again, so the hundred writes in one case met the
    // limit on a busy runner.
    for (const condition of [
      "now() - record.created_at > duration('1h')",
      "record.created_at > timestamp('2025-01-01T00:00:00Z')",
      'record.updated_at > record.created_at',
      "previous != null && previous.created_at != null && previous.created_at > timestamp('2025-01-01T00:00:00Z')",
    ]) {
      const sites: Array<[site: string, writes: Write[]]> = [
        ...AFTER_STAMP_EVENTS.map((events): [string, Write[]] => [`${events.join(' + ')} hook`, hookWrites(condition, events)]),
        ...FLOW_TRIGGERS.map((trigger): [string, Write[]] => [`${trigger} flow`, flowWrites(condition, [trigger])]),
      ];
      for (const [site, siteWrites] of sites) {
        it(`⭐ CONTROL — accepted at both, ${site}: ${condition}`, () => {
          for (const write of siteWrites) {
            expect(atBuild(write), label(write, condition)).toEqual([]);
            expect(atDoor(write), label(write, condition)).toEqual([]);
          }
        });
      }
    }

    it('⭐ CONTROL — on an object the platform provisions no storage for, the ordering is refused at the build as at the door', () => {
      const external = { ...account, external: { datasource: 'remote', remoteName: 'ACCOUNT' } };
      const condition = "record.created_at > timestamp('2025-01-01T00:00:00Z')";
      for (const write of [...hookWrites(condition, ['afterUpdate']), ...flowWrites(condition)]) {
        const door = atDoor(write, [applyInjectedSystemColumns(external)]).filter(isNullGuard);
        expect(door.filter(nullGuardOn('created_at')), label(write, condition)).toHaveLength(1);
        expect(atBuild(write, [external]).filter(isNullGuard), label(write, condition)).toEqual(door);
      }
    });
  });

  // #41980 — measured on the real `ObjectQLPlugin`, `AutomationServicePlugin` and
  // `RecordChangeTriggerPlugin` over sqlite, in both plugin orders: the trigger
  // registers a flow's hook with no priority (100), so a `record-before-create`
  // flow runs after `sys_stamp_audit_insert` (priority 10). Its `record` held
  // both columns as ISO text on a member, a system and a context-less write;
  // `record.created_at > timestamp(…)` and `record.updated_at >=
  // record.created_at` held and `record.created_at == null` did not. So the
  // ordering is left out there as on any stamped row, and nothing else is.
  describe('a `record-before-create` flow reads `created_at` / `updated_at` already stamped (#41980)', () => {
    const beforeCreate = (condition: string): Write[] => (['start', 'edge', 'branch'] as const).map((slot): Write => ({
      type: 'flow', item: flowAt(slot, condition, 'crm_account', 'record-before-create'), collection: 'flows',
    }));

    it('⭐ LIT — an unguarded ordering over the current row\'s stamps is accepted at both doors, at every slot', () => {
      for (const condition of [
        "record.created_at > timestamp('2025-01-01T00:00:00Z')",
        "created_at > timestamp('2025-01-01T00:00:00Z')",
        'record.updated_at >= record.created_at',
      ]) {
        for (const write of beforeCreate(condition)) {
          expect(atBuild(write), label(write, condition)).toEqual([]);
          expect(atDoor(write), label(write, condition)).toEqual([]);
        }
      }
    });

    it('⭐ CONTROL — a column no stamp fills before the insert, and `previous`, are still refused at both doors', () => {
      for (const [condition, operand] of [
        ["record.owner_id > 'a'", 'record.owner_id'],
        ["previous.created_at > timestamp('2025-01-01T00:00:00Z')", 'previous.created_at'],
      ] as const) {
        for (const write of beforeCreate(condition)) {
          const door = atDoor(write);
          expect(door.filter((f) => f.message.includes(`\`${operand}\``) && f.message.includes('declares as nullable')), label(write, condition)).toHaveLength(1);
          expect(atBuild(write), label(write, condition)).toEqual(door);
        }
      }
    });
  });

  it('⭐ CONTROL — the guarded spelling publishes and builds over every injected column', () => {
    for (const column of NULLABLE_INJECTED) {
      const condition = `record.${column} != null && record.${column} > 'a'`;
      for (const write of writes(condition)) {
        expect(atBuild(write), label(write, condition)).toEqual([]);
        expect(atDoor(write), label(write, condition)).toEqual([]);
      }
    }
  });

  it('⭐ CONTROL — an injected column the author declares keeps the author\'s verdict at the build, as at the door', () => {
    // `required: true` is the author's own claim that the column is valued.
    const declared = { ...account, fields: { ...account.fields, owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner', required: true } } };
    const condition = "record.owner_id > 'a'";
    for (const write of writes(condition)) {
      expect(atBuild(write, [declared]), label(write, condition)).toEqual([]);
      expect(atDoor(write, [applyInjectedSystemColumns(declared)]), label(write, condition)).toEqual([]);
    }
  });

  it('⭐ CONTROL — an unguarded ordering over a declared nullable field is refused at the door and at the build alike', () => {
    for (const write of writes('record.amount > 0')) {
      const door = atDoor(write);
      expect(door, label(write, 'record.amount > 0')).toHaveLength(1);
      expect(door[0]!.message).toContain('declares as nullable');
      expect(door, label(write, 'record.amount > 0')).toEqual(atBuild(write));
    }
  });
});

// #34196 — a validation rule and a field's `requiredWhen` run in the engine
// before the driver writes `organization_id` (driver-sql fills it at the
// insert call), so the column is `null` there on every create through the
// data API, REST, import and a flow; a system write (an `isSystem` data-API
// write, a flow running as system) carries no `owner_id` / `created_by`, on
// create and on the update of such a row. Both doors judge these two sites
// over the object as authored, which declares none of the injected columns,
// so until now neither refused an unguarded ordering over one. They now judge
// the same injected columns the flow and hook sites do; `created_at` /
// `updated_at` are stamped before the rules run and stay unjudged.
describe('a validation rule or requiredWhen over an injected system column is judged at os build and at the object publish door (#34196)', () => {
  const account = {
    name: 'crm_account',
    label: 'Account',
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' }, note: { type: 'text', label: 'Note' } },
  };
  type Site = 'validation rule' | 'requiredWhen';
  const SITES: readonly Site[] = ['validation rule', 'requiredWhen'];
  /** The object as authored, carrying the predicate at one of the two sites. */
  const objectWith = (site: Site, condition: string, base: Rec = account): Rec => site === 'validation rule'
    ? { ...base, validations: [{ name: 'probe_rule', type: 'script', condition, message: 'Probe', severity: 'error' }] }
    : { ...base, fields: { ...account.fields, note: { type: 'text', label: 'Note', requiredWhen: condition } } };
  const shape = (f: { rule: string; where: string; path?: string; message: string }) =>
    ({ rule: f.rule, where: f.where, path: f.path, message: f.message });
  const atBuild = (obj: Rec) => {
    const stack = { objects: [obj] };
    return runAuthoringRules('build', { normalized: stack, parsed: stack })
      .filter((f) => f.rule === EXPRESSION_INVALID).map(shape);
  };
  /** The object publish door: the written body as authored, the live object as served. */
  const atDoor = (obj: Rec) => {
    const { errors, advisories } = runRuntimeAuthoringRules({ type: 'object', item: obj, context: { objects: [applyInjectedSystemColumns(obj)] } });
    return [...errors, ...advisories].filter((f) => f.rule === EXPRESSION_INVALID).map(shape);
  };
  const nullGuardOn = (column: string) => (f: { message: string }) =>
    f.message.includes(`\`record.${column}\``) && f.message.includes('declares as nullable');

  it('⭐ LIT — an unguarded ordering over organization_id, owner_id or created_by is refused at both doors, with the same finding', () => {
    for (const column of ['organization_id', 'owner_id', 'created_by']) {
      for (const site of SITES) {
        const obj = objectWith(site, `record.${column} > 'a'`);
        const build = atBuild(obj);
        expect(build, `${site}: ${column}`).toHaveLength(1);
        expect(build.filter(nullGuardOn(column)), `${site}: ${column}`).toHaveLength(1);
        expect(build[0]!.message, `${site}: ${column}`).toContain('the write is rejected fail-closed');
        // The door spells the path by object name, the build by index; the finding is the same.
        const noPath = ({ rule, where, message }: { rule: string; where: string; message: string }) => ({ rule, where, message });
        expect(atDoor(obj).map(noPath), `${site}: ${column}`).toEqual(build.map(noPath));
      }
    }
  });

  it('⭐ LIT — the other injected columns a write can hold null in are judged too, and arithmetic as well as ordering', () => {
    for (const column of ['updated_by', 'queue']) {
      for (const site of SITES) {
        const obj = objectWith(site, `record.${column} > 'a'`);
        expect(atBuild(obj).filter(nullGuardOn(column)), `${site}: ${column}`).toHaveLength(1);
        expect(atDoor(obj).filter(nullGuardOn(column)), `${site}: ${column}`).toHaveLength(1);
      }
    }
    for (const site of SITES) {
      const obj = objectWith(site, "record.owner_id + 'x' == 'ax'");
      expect(atBuild(obj).filter(nullGuardOn('owner_id')), site).toHaveLength(1);
      expect(atDoor(obj).filter(nullGuardOn('owner_id')), site).toHaveLength(1);
    }
  });

  it('⭐ LIT — a rule an objectExtensions entry adds is judged against its target\'s injected columns at os build', () => {
    const stack = {
      objects: [account],
      objectExtensions: [{ extend: 'crm_account', validations: [{ name: 'ext_rule', type: 'script', condition: "record.owner_id > 'a'", message: 'Probe', severity: 'error' }] }],
    };
    const build = runAuthoringRules('build', { normalized: stack, parsed: stack })
      .filter((f) => f.rule === EXPRESSION_INVALID).map(shape);
    expect(build.filter(nullGuardOn('owner_id'))).toHaveLength(1);
    expect(build[0]!.where).toContain('objectExtensions[0]');
  });

  it('⭐ LIT — an advisory rule is judged too, with the fail-open consequence', () => {
    const obj = { ...account, validations: [{ name: 'probe_rule', type: 'script', condition: "record.organization_id > 'a'", message: 'Probe', severity: 'warning' }] };
    const build = atBuild(obj).filter(nullGuardOn('organization_id'));
    expect(build).toHaveLength(1);
    expect(build[0]!.message).toContain('SKIPPED fail-open');
  });

  it('⭐ CONTROL — the guarded spelling builds and publishes', () => {
    for (const column of ['organization_id', 'owner_id', 'created_by']) {
      for (const site of SITES) {
        const obj = objectWith(site, `record.${column} != null && record.${column} > 'a'`);
        expect(atBuild(obj), `${site}: ${column}`).toEqual([]);
        expect(atDoor(obj), `${site}: ${column}`).toEqual([]);
      }
    }
  });

  it('⭐ CONTROL — created_at / updated_at stay unjudged: the audit stamp writes both before the rules run', () => {
    for (const condition of ["record.created_at > timestamp('2025-01-01T00:00:00Z')", 'record.updated_at > record.created_at']) {
      for (const site of SITES) {
        const obj = objectWith(site, condition);
        expect(atBuild(obj), `${site}: ${condition}`).toEqual([]);
        expect(atDoor(obj), `${site}: ${condition}`).toEqual([]);
      }
    }
  });

  it('⭐ CONTROL — an injected column the author declares required keeps the author\'s verdict', () => {
    const declared = { ...objectWith('validation rule', "record.owner_id > 'a'"), fields: { ...account.fields, owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner', required: true } } };
    expect(atBuild(declared)).toEqual([]);
  });

  // A `managedBy: 'synced'` object also carries the six `_sync_` provenance
  // columns (ADR-0153 D4). [#41005] Measured on the engine: a system-context
  // write is not the pull and may create a synced row, and the engine refuses
  // a `_sync_` key in any write but the pull's, so such a row holds `null` in
  // all six, and a validation rule ordering any of them unguarded refused the
  // create; `_sync_run_id` is also `null` on a pull no ledger keeps the run
  // of, and `_sync_deleted_at` on every row no delete has marked. So the two
  // rule sites judge all six, as the flow and hook sites do.
  const synced: Rec = { ...account, name: 'crm_synced_account', managedBy: 'synced' };
  const SYNC_COLUMN_READS: ReadonlyArray<[string, string]> = [
    ['_sync_source', "record._sync_source > 'a'"],
    ['_sync_external_id', "record._sync_external_id > 'a'"],
    ['_sync_pulled_at', "record._sync_pulled_at > timestamp('2025-01-01T00:00:00Z')"],
    ['_sync_run_id', "record._sync_run_id > 'a'"],
    ['_sync_deleted_at', "record._sync_deleted_at > timestamp('2025-01-01T00:00:00Z')"],
    ['_sync_source_package', "record._sync_source_package > 'a'"],
  ];

  it('⭐ LIT — on a synced object an unguarded ordering over each `_sync_` provenance column is refused at both doors, with the same finding (#41005)', () => {
    const noPath = ({ rule, where, message }: { rule: string; where: string; message: string }) => ({ rule, where, message });
    for (const [column, condition] of SYNC_COLUMN_READS) {
      for (const site of SITES) {
        const obj = objectWith(site, condition, synced);
        const build = atBuild(obj);
        expect(build.filter(nullGuardOn(column)), `${site}: ${column}`).toHaveLength(1);
        expect(build, `${site}: ${column}`).toHaveLength(1);
        expect(atDoor(obj).map(noPath), `${site}: ${column}`).toEqual(build.map(noPath));
      }
    }
  });

  it('⭐ CONTROL — on a synced object the guarded spelling of each `_sync_` column builds and publishes (#41005)', () => {
    for (const [column, condition] of SYNC_COLUMN_READS) {
      const guarded = `record.${column} != null && ${condition}`;
      for (const site of SITES) {
        const obj = objectWith(site, guarded, synced);
        expect(atBuild(obj), `${site}: ${column}`).toEqual([]);
        expect(atDoor(obj), `${site}: ${column}`).toEqual([]);
      }
    }
  });

  it('⭐ LIT — on a synced object the measured injected columns it carries are still judged at both doors', () => {
    for (const column of ['organization_id', 'created_by', 'updated_by']) {
      for (const site of SITES) {
        const obj = objectWith(site, `record.${column} > 'a'`, synced);
        expect(atBuild(obj).filter(nullGuardOn(column)), `${site}: ${column}`).toHaveLength(1);
        expect(atDoor(obj).filter(nullGuardOn(column)), `${site}: ${column}`).toHaveLength(1);
      }
    }
  });

  it('⭐ LIT — the MCP validate_expression judge at a validation site gives the same verdict', () => {
    const judged = (expression: string) => judgeAuthoredSiteExpression({
      site: 'validation', objectName: 'crm_account', expression, objects: [applyInjectedSystemColumns(account)],
    });
    expect(judged("record.owner_id > 'a'").filter(nullGuardOn('owner_id'))).toHaveLength(1);
    expect(judged("record.owner_id != null && record.owner_id > 'a'")).toEqual([]);
  });
});

describe('a field an objectExtensions entry adds gets the field-rule verdicts a declared field gets, at os build and at the object_extension door (#41004)', () => {
  // Measured on the engine: the registry folds an extension's field into its
  // target, and a `requiredWhen: 'record.amount > 1000'` on it refused the
  // create with `amount` empty ("could not be evaluated … dyn<null> > int"),
  // exactly as on a declared field, while `os validate` and the
  // `object_extension` door returned no finding for the extension's field.
  const account = {
    name: 'crm_account',
    label: 'Account',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      amount: { type: 'number', label: 'Amount' },
      parent_acct: { type: 'lookup', label: 'Parent', reference: 'crm_account' },
    },
  };
  const note = (requiredWhen: string) => ({ type: 'text', label: 'Note', requiredWhen });
  const shape = (f: { rule: string; where: string; message: string }) => ({ rule: f.rule, where: f.where, message: f.message });
  const atBuild = (stack: Rec) => runAuthoringRules('build', { normalized: stack, parsed: stack })
    .filter((f) => f.rule === EXPRESSION_INVALID).map(shape);
  const declaredAtBuild = (requiredWhen: string) => atBuild({ objects: [{ ...account, fields: { ...account.fields, note: note(requiredWhen) } }] });
  const extendedAtBuild = (requiredWhen: string) => atBuild({ objects: [account], objectExtensions: [{ extend: 'crm_account', fields: { note: note(requiredWhen) } }] });
  const extendedAtDoor = (requiredWhen: string) => {
    const { errors, advisories } = runRuntimeAuthoringRules({
      type: 'object_extension',
      item: { extend: 'crm_account', fields: { note: note(requiredWhen) } },
      context: { objects: [applyInjectedSystemColumns(account)] },
    });
    return [...errors, ...advisories].filter((f) => f.rule === EXPRESSION_INVALID).map(shape);
  };
  /** The declared field's finding, relocated to the extension entry. */
  const atEntry = (findings: Array<{ rule: string; where: string; message: string }>) => findings.map((f) => ({
    ...f, where: f.where.replace("object 'crm_account' · field", "object 'crm_account' · objectExtensions[0] · field"),
  }));

  for (const [title, source] of [
    ['an unguarded ordering over a nullable field (the null guard)', 'record.amount > 1000'],
    ['an unguarded ordering over an injected column', "record.owner_id > 'a'"],
    ['a read through a reference (the #20078 traversal refusal)', "record.parent_acct.name == 'x'"],
    ['a bare field reference', 'amount > 1000'],
    ['an unknown field', 'record.amout > 1000'],
    ['a `parent` read on an object with no master', 'parent.amount > 1000'],
  ] as const) {
    it(`⭐ LIT — ${title}: the declared field's finding, located at the entry, at both doors`, () => {
      const declared = declaredAtBuild(source);
      expect(declared, source).toHaveLength(1);
      expect(declared[0]!.where).toBe("object 'crm_account' · field 'note' requiredWhen");
      expect(extendedAtBuild(source), source).toEqual(atEntry(declared));
      expect(extendedAtDoor(source), source).toEqual(atEntry(declared));
    });
  }

  it('⭐ LIT — the traversal refusal judges an added field\'s `readonlyWhen` too', () => {
    const stack = { objects: [account], objectExtensions: [{ extend: 'crm_account', fields: { note: { type: 'text', label: 'Note', readonlyWhen: "record.parent_acct.name == 'x'" } } }] };
    const found = atBuild(stack);
    expect(found).toHaveLength(1);
    expect(found[0]!.where).toBe("object 'crm_account' · objectExtensions[0] · field 'note' readonlyWhen");
  });

  it('⭐ CONTROL — the guarded spelling builds and publishes', () => {
    const guarded = 'record.amount != null && record.amount > 1000';
    expect(extendedAtBuild(guarded)).toEqual([]);
    expect(extendedAtDoor(guarded)).toEqual([]);
  });

  it('⭐ CONTROL — on a target the stack does not declare, the `parent` gate is not decided and no field is refused as unknown', () => {
    const stack = { objectExtensions: [{ extend: 'other_pkg_account', fields: { note: note('parent.amount > 1000 || record.amout > 1') } }] };
    expect(atBuild(stack)).toEqual([]);
  });
});

describe('a validation rule or formula reading through an injected lookup is judged as through a declared one (#34195)', () => {
  // Measured on the engine: a validation rule reading `record.owner_id.nmae`
  // refused every write ("'sys_user' declares no 'nmae'"), whatever
  // `owner_id` held; `record.owner_id != null && record.owner_id.name ==
  // 'Ann'` refused every write ("reads a reference field both through the
  // relationship and as a value"); a formula reading `record.owner_id.nmae`
  // read null on every row, and one reading `record.owner_id.name` read the
  // owner's name. Both doors accepted all of them.
  const user = { name: 'sys_user', label: 'User', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
  const account = { name: 'crm_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
  const withRule = (rule: Rec) => ({ ...account, validations: [{ name: 'probe_rule', message: 'Probe', severity: 'error', ...rule }] });
  const withFormula = (expression: string) => ({ ...account, fields: { ...account.fields, owner_name: { type: 'formula', label: 'Owner name', returnType: 'text', expression } } });
  const messages = (objects: Rec[]) => {
    const stack = { objects };
    return runAuthoringRules('build', { normalized: stack, parsed: stack })
      .filter((f) => f.rule === EXPRESSION_INVALID).map((f) => f.message);
  };
  const atDoor = (obj: Rec) => {
    const { errors, advisories } = runRuntimeAuthoringRules({
      type: 'object', item: obj, context: { objects: [applyInjectedSystemColumns(obj), applyInjectedSystemColumns(user)] },
    });
    return [...errors, ...advisories].filter((f) => f.rule === EXPRESSION_INVALID).map((f) => f.message);
  };
  const unknownLeaf = (m: string) => m.startsWith('unknown field `nmae` on `sys_user`');
  const both = (m: string) => m.includes('`record.owner_id` is read BOTH through the relationship');

  it('⭐ LIT — a leaf the target does not declare is refused at a validation rule, at both doors', () => {
    const obj = withRule({ type: 'script', condition: "record.owner_id.nmae == 'x'" });
    expect(messages([obj, user]).filter(unknownLeaf)).toHaveLength(1);
    expect(atDoor(obj).filter(unknownLeaf)).toHaveLength(1);
  });

  it('⭐ LIT — a leaf the target does not declare is refused at a formula field', () => {
    expect(messages([withFormula('record.owner_id.nmae'), user]).filter((m) => m.startsWith('unknown field `nmae` on `sys_user`: this formula'))).toHaveLength(1);
  });

  it('⭐ LIT — the reference read both through the hop and as a plain value is refused, whatever the target', () => {
    const obj = withRule({ type: 'script', condition: "record.owner_id != null && record.owner_id.name == 'x'" });
    expect(messages([obj, user]).filter(both)).toHaveLength(1);
    expect(messages([obj]).filter(both)).toHaveLength(1);
    expect(atDoor(obj).filter(both)).toHaveLength(1);
  });

  it('⭐ CONTROL — a declared leaf, and the guard as a `conditional` rule\'s `when`, build and publish', () => {
    const obj = withRule({
      type: 'conditional', when: 'record.owner_id != null',
      then: { name: 'probe_then', type: 'script', condition: "record.owner_id.name == 'x'", message: 'Probe', severity: 'error' },
    });
    expect(messages([obj, user])).toEqual([]);
    expect(atDoor(obj)).toEqual([]);
    expect(messages([withFormula('record.owner_id.name'), user])).toEqual([]);
  });

  it('⭐ CONTROL — with the target outside the stack the leaf is not judged, as for a declared lookup', () => {
    expect(messages([withRule({ type: 'script', condition: "record.owner_id.nmae == 'x'" })]).filter(unknownLeaf)).toEqual([]);
  });
});

describe('an operator on an optional read in a flow condition (#46194)', () => {
  const at: Record<string, (condition: string) => Rec> = {
    start: (condition) => flow({ nodes: [start({ condition }), { id: 'alert', type: 'end' }], edges: [{ id: 'e1', source: 'start', target: 'alert' }] }),
    edge: (condition) => flow({ edges: [
      { id: 'e1', source: 'start', target: 'triage' },
      { id: 'e2', source: 'triage', target: 'alert', condition },
      { id: 'e3', source: 'triage', target: 'calm', isDefault: true },
    ] }),
  };
  const errorsOf = (f: Rec) =>
    validateStackExpressions({ objects: [project], flows: [f] }).filter((i) => i.severity === 'error').map((i) => i.message);

  it.each(['start', 'edge'])('names both ways out on the %s condition, and never the bare null test', (site) => {
    for (const source of ['record.?budget > 5', '5 < record.?budget', 'record.budget != null && record.?budget > 5']) {
      const messages = errorsOf(at[site]!(source));
      expect(messages.length, source).toBeGreaterThan(0);
      for (const message of messages) {
        expect(message, source).toContain('`has(record.budget) && record.budget != null && (…)`');
        expect(message, source).toMatch(/`coalesce\(record\.(\?budget\.orValue\(null\)|budget), <default>\)`/);
        expect(message, source).not.toContain("Guard it with '!= null'");
      }
    }
    expect(errorsOf(at[site]!('record.?budget.?c > 1'))[0]).toContain('`coalesce(record.?budget.?c.orValue(null), <default>)`');
    // CONTROL: both ways out are clean.
    // [#46878] `.orValue()` leaves a stored null, so it is refused as well.
    expect(errorsOf(at[site]!('record.?budget.orValue(0) > 5'))).toEqual([expect.stringContaining('`record.?budget.orValue(0)`')]);
    for (const source of ['coalesce(record.budget, 0) > 5', 'coalesce(record.?budget.orValue(null), 0) > 5', 'has(record.budget) && record.budget != null && (record.budget > 5)']) {
      expect(errorsOf(at[site]!(source)), source).toEqual([]);
    }
  });
});
