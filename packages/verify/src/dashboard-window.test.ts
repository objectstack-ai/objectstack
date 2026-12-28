// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 100 — spawns the real producer once per single-cause fixture: four in-process boots of the real stack (the fixture app, the drop and zero negative-control apps, the day-turn app), each running the family's proofs once on a frozen clock; slowest CI reading 73.29 s (run 40200279306, refresh PR #25960's window (hourly runs 40200279306 to 40272142430)) x 1.25, rounded up; read before this file paid its first boot at module scope
//
// The dashboard date-window family — what it reads from the metadata, what it
// proves on a real stack, and the controls that keep its green honest:
//
//   • two NEGATIVE controls, each an app whose own plugin keeps the window
//     from reaching storage — an aggregate middleware on the engine's
//     published seam (`registerMiddleware`), no engine change: one drops the
//     window from the query (a floor that matches every row), one makes a
//     windowed query match nothing (a window that zeroes the widget). Both are
//     found — on a count, a sum and a derived ratio alike — and the first is
//     named inert;
//   • a DERIVED-VALUE control: a door whose derived value is not the op over
//     the operands it answers beside it is contradicted, while its operands
//     hold;
//   • the ATTRIBUTION control: an app hook that rewrites the window's field on
//     write makes the probe not run, never contradicted — the family judges a
//     window only over rows that read back as written;
//   • the DAY TURN: a run that crosses UTC midnight between its start (where
//     the presets resolve) and a measure's probe does not run that measure,
//     never contradicts it.
//
// Every run here is made on a frozen clock (`onFrozenClock`, below), so no
// verdict depends on the hour the suite runs at; the runs that judge anything
// but the day turn start from a wall clock 100 ms before UTC midnight
// (`wallClockAtMidnight`), so a run that lost its frozen clock fails on any
// day, not only on the one whose run crosses 00:00Z.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

import { defineStack } from '@objectstack/spec';
import { DATE_RANGE_PRESETS } from '@objectstack/spec/data';
// The boot reaches it through a dynamic import: loaded here, not inside a clocked case
// (`scripts/check-test-source-alias.mjs`).
import '@objectstack/service-automation';

import { bootStack, type VerifyStack } from './harness.js';
import { warmUpBoot } from './boot-warm-up.testkit.js';
import {
  deriveDashboardWindowCases,
  runDashboardWindowProofs,
  formatDashboardWindowReport,
  type DashboardWindowReport,
} from './dashboard-window.js';

// The boot's first load, paid during collection rather than in the first
// case's clock (see `boot-warm-up.testkit.ts`). The first boot below uses the
// default options.
await warmUpBoot();

// Booting the full in-process stack runs well past vitest's 5s default.
const BOOT_TIMEOUT = 120_000;
const RUN_TIMEOUT = 240_000;

const ticket = {
  name: 'wnd_ticket',
  label: 'Ticket',
  fields: {
    subject: { type: 'text', label: 'Subject', required: true },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }] },
    priority: { type: 'select', label: 'Priority', options: [{ value: 'high', label: 'High' }, { value: 'low', label: 'Low' }] },
    is_closed: { type: 'boolean', label: 'Closed' },
    effort: { type: 'number', label: 'Effort' },
    opened_at: { type: 'datetime', label: 'Opened at' },
    due_on: { type: 'date', label: 'Due on' },
    assignee: { type: 'lookup', label: 'Assignee', reference: 'wnd_agent' },
  },
};

const source = {
  manifest: { id: 'com.example.dashboard-window', namespace: 'wnd', version: '0.0.1', type: 'app', name: 'Dashboard Window Fixture' },
  hooks: [
    {
      // An app rule requiring a field only in some state: a closed ticket needs its effort.
      name: 'wnd_closed_needs_effort',
      object: 'wnd_ticket',
      events: ['beforeInsert'],
      handler: async (ctx: { input: Record<string, unknown> }) => {
        if (ctx.input.is_closed === true && ctx.input.effort == null) {
          throw Object.assign(new Error('Effort is required on a closed ticket'), { code: 'VALIDATION_FAILED', status: 400 });
        }
      },
    },
  ],
  objects: [
    { name: 'wnd_agent', label: 'Agent', fields: { name: { type: 'text', label: 'Name', required: true } } },
    ticket,
  ],
  datasets: [
    {
      name: 'ticket_metrics',
      label: 'Ticket metrics',
      object: 'wnd_ticket',
      dimensions: [
        { name: 'status', label: 'Status', field: 'status', type: 'string' },
        { name: 'priority', label: 'Priority', field: 'priority', type: 'string' },
      ],
      measures: [
        { name: 'ticket_count', label: 'Tickets', aggregate: 'count' },
        { name: 'closed_count', label: 'Closed', aggregate: 'count', filter: { is_closed: true } },
        { name: 'assigned_count', label: 'Assigned', aggregate: 'count', field: 'assignee' },
        { name: 'avg_effort', label: 'Effort', aggregate: 'avg', field: 'effort' },
        { name: 'closed_rate', label: 'Closed rate', derived: { op: 'ratio', of: ['closed_count', 'ticket_count'] } },
        { name: 'effort_total', label: 'Effort total', aggregate: 'sum', field: 'effort' },
        { name: 'effort_opposite', label: 'Effort, opposite sign', aggregate: 'sum', field: 'effort', reverseSign: true },
        { name: 'open_count', label: 'Not closed', derived: { op: 'difference', of: ['ticket_count', 'closed_count'] } },
        { name: 'effort_per_ticket', label: 'Effort per ticket', derived: { op: 'ratio', of: ['effort_total', 'ticket_count'] } },
        { name: 'effort_index', label: 'Effort index', derived: { op: 'ratio', of: ['avg_effort', 'ticket_count'] } },
        { name: 'rate_of_rate', label: 'Rate of rate', derived: { op: 'ratio', of: ['closed_rate', 'ticket_count'] } },
        { name: 'distinct_effort', label: 'Distinct effort', aggregate: 'count_distinct', field: 'effort' },
      ],
    },
    {
      name: 'ticket_stock',
      label: 'Ticket stock',
      object: 'wnd_ticket',
      dimensions: [{ name: 'opened', label: 'Opened', field: 'opened_at', type: 'date' }],
      measures: [
        { name: 'opened_count', label: 'Opened', aggregate: 'count' },
        { name: 'before_count', label: 'Before', aggregate: 'count', balance: { at: 'start' } },
        { name: 'by_end_count', label: 'By the end', aggregate: 'count', balance: { at: 'end' } },
        { name: 'growth', label: 'Growth', derived: { op: 'ratio', of: ['opened_count', 'before_count'] } },
      ],
    },
    {
      name: 'user_metrics',
      label: 'User metrics',
      object: 'sys_user',
      dimensions: [],
      measures: [{ name: 'user_count', label: 'Users', aggregate: 'count' }],
    },
  ],
  dashboards: [
    {
      name: 'wnd_desk',
      label: 'Desk',
      dateRange: { field: 'opened_at', defaultRange: 'last_30_days' },
      widgets: [
        { id: 'open_tickets', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filter: { status: 'open' } },
        { id: 'by_status', type: 'bar', dataset: 'ticket_metrics', dimensions: ['status'], values: ['ticket_count'] },
        { id: 'due_window', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filterBindings: { dateRange: 'due_on' } },
        { id: 'mine', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filter: { owner_id: '{current_user_id}' } },
        { id: 'closed_tickets', type: 'metric', dataset: 'ticket_metrics', values: ['closed_count'] },
        { id: 'with_assignee', type: 'metric', dataset: 'ticket_metrics', values: ['assigned_count'] },
        { id: 'high_or_low', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filter: { priority: { $in: ['high', 'low'] } } },
        // A declared option the condition does not exclude holds the column.
        { id: 'not_closed', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filter: { status: { $nin: ['closed'] } } },
        { id: 'mixed', type: 'table', dataset: 'ticket_metrics', dimensions: ['priority'], values: ['ticket_count', 'avg_effort'] },
        // A sum, alone, grouped and beside a count; derived measures over counts and sums.
        { id: 'effort_sum', type: 'metric', dataset: 'ticket_metrics', values: ['effort_total'] },
        { id: 'opposite', type: 'metric', dataset: 'ticket_metrics', values: ['effort_opposite'] },
        { id: 'workload', type: 'bar', dataset: 'ticket_metrics', dimensions: ['priority'], values: ['effort_total'] },
        { id: 'count_and_sum', type: 'table', dataset: 'ticket_metrics', values: ['ticket_count', 'effort_total'] },
        { id: 'rate', type: 'metric', dataset: 'ticket_metrics', values: ['closed_rate'] },
        { id: 'still_open', type: 'metric', dataset: 'ticket_metrics', values: ['open_count'] },
        { id: 'per_ticket', type: 'bar', dataset: 'ticket_metrics', dimensions: ['status'], values: ['effort_per_ticket'] },
        // Outside the population, each with its reason.
        { id: 'trend', type: 'line', dataset: 'ticket_metrics', values: ['ticket_count'], filterBindings: { dateRange: false } },
        { id: 'effort', type: 'metric', dataset: 'ticket_metrics', values: ['avg_effort'] },
        { id: 'index', type: 'metric', dataset: 'ticket_metrics', values: ['effort_index'] },
        { id: 'nested', type: 'metric', dataset: 'ticket_metrics', values: ['rate_of_rate'] },
        { id: 'distinct', type: 'metric', dataset: 'ticket_metrics', values: ['distinct_effort'] },
        { id: 'stock', type: 'table', dataset: 'ticket_stock', values: ['before_count', 'by_end_count', 'growth'] },
        // Judged by its plain measure alone.
        { id: 'stock_and_opened', type: 'table', dataset: 'ticket_stock', values: ['by_end_count', 'opened_count'] },
        { id: 'recent', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filter: { opened_at: { $gte: '{30_days_ago}' } } },
        { id: 'either', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filter: { $or: [{ status: 'open' }, { is_closed: true }] } },
        { id: 'not_x', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filter: { subject: { $ne: 'x' } } },
        { id: 'by_subject', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filterBindings: { dateRange: 'subject' } },
        { id: 'ghost', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'], filterBindings: { dateRange: 'closed_on' } },
        { id: 'users', type: 'metric', dataset: 'user_metrics', values: ['user_count'] },
      ],
    },
    {
      // No `field`: the window lands on the filter's own default, `created_at`.
      name: 'wnd_overview',
      label: 'Overview',
      dateRange: { defaultRange: 'this_month' },
      widgets: [{ id: 'all_tickets', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'] }],
    },
    { name: 'wnd_plain', label: 'Plain', widgets: [{ id: 'plain', type: 'metric', dataset: 'ticket_metrics', values: ['ticket_count'] }] },
  ],
};

const PROVEN = [
  'open_tickets', 'by_status', 'due_window', 'mine', 'closed_tickets', 'with_assignee', 'high_or_low', 'not_closed', 'mixed',
  'effort_sum', 'opposite', 'workload', 'count_and_sum', 'rate', 'still_open', 'per_ticket', 'stock_and_opened', 'all_tickets',
];

const widgetOf = (report: DashboardWindowReport, widget: string) => {
  const r = report.results.find((x) => x.widget === widget);
  if (!r) throw new Error(`no result for ${widget}`);
  return r;
};

// ── The clock ───────────────────────────────────────────────────────────────

const utcDay = (now: Date) => now.toISOString().slice(0, 10);

/**
 * Run `run` on a clock frozen at noon UTC of the day it starts on, then give
 * the real clock back. The family reads the clock through `Date` alone: once
 * when the run starts (the presets resolve there), then per measure for its
 * fixture day; the server it asks resolves the same presets on `new Date()`
 * in this process. So only `Date` is faked (every timer stays real), and a
 * run on the real clock that crosses UTC midnight between those reads gets
 * the probe's day-turn `not-run`, a correct answer and the wrong one for a
 * case that asserts any other verdict.
 */
async function onFrozenClock<T>(run: () => Promise<T>): Promise<T> {
  const day = utcDay(new Date());
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(`${day}T12:00:00.000Z`));
  try {
    return await run();
  } finally {
    vi.useRealTimers();
  }
}

/**
 * The pin: the wall clock 100 ms before UTC midnight on today's date, moving
 * at its real pace (only `Date` is faked; the clock ticks on a real interval).
 * A run started on it without `onFrozenClock` crosses midnight in its first
 * measure and is not run.
 */
function wallClockAtMidnight(): void {
  const day = utcDay(new Date());
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(Date.parse(`${day}T23:59:59.900Z`));
}

describe('deriveDashboardWindowCases — what the family reads from the metadata', () => {
  it("reads the binding through the spec's parse and names every widget it cannot compare", () => {
    const cases = new Map(deriveDashboardWindowCases(source).map((c) => [`${c.dashboard}/${c.widget}`, c]));
    // The plain dashboard declares no window, so none of its widgets is a case.
    expect([...cases.keys()].filter((k) => k.startsWith('wnd_plain/'))).toEqual([]);
    expect(cases.get('wnd_desk/open_tickets')).toMatchObject({ object: 'wnd_ticket', field: 'opened_at', binding: 'default', filter: { status: 'open' } });
    expect(cases.get('wnd_desk/due_window')).toMatchObject({ field: 'due_on', binding: 'explicit' });
    // An unauthored `field` is the filter's own default.
    expect(cases.get('wnd_overview/all_tickets')).toMatchObject({ field: 'created_at', binding: 'default' });
    expect(cases.get('wnd_desk/trend')).toMatchObject({ unbound: true });
    expect(cases.get('wnd_desk/with_assignee')!.measures).toEqual([{ measure: 'assigned_count', countField: 'assignee' }]);
    expect(cases.get('wnd_desk/closed_tickets')!.measures).toEqual([{ measure: 'closed_count', filter: { is_closed: true } }]);
    expect(cases.get('wnd_desk/mixed')!.measures.map((m) => m.excluded?.kind ?? 'probed')).toEqual(['probed', 'not-a-count']);
    // A sum and a derived measure over counts or sums are in the population.
    expect(cases.get('wnd_desk/effort_sum')!.measures).toEqual([{ measure: 'effort_total' }]);
    expect(cases.get('wnd_desk/rate')!.measures).toEqual([{ measure: 'closed_rate' }]);
    expect(cases.get('wnd_desk/rate')!.excluded).toBeUndefined();
    expect(cases.get('wnd_desk/per_ticket')!.excluded).toBeUndefined();
    // A balance reads past the window, so it stays out; the plain measure beside it is judged.
    const stock = cases.get('wnd_desk/stock')!;
    expect(stock.measures.map((m) => m.excluded?.kind)).toEqual(['balance', 'balance', 'balance']);
    expect(stock.excluded).toMatchObject({ kind: 'balance' });
    expect(stock.measures[0].excluded!.reason).toContain('"before_count" is the balance at the start of the window');
    expect(stock.measures[1].excluded!.reason).toContain('"by_end_count" is the balance at the end of the window');
    expect(cases.get('wnd_desk/stock_and_opened')!.measures.map((m) => m.excluded?.kind ?? 'probed')).toEqual(['balance', 'probed']);
    // What is not additive stays out, and says why.
    expect(cases.get('wnd_desk/effort')!.excluded).toMatchObject({ kind: 'no-count-measure' });
    expect(cases.get('wnd_desk/effort')!.excluded!.reason).toMatch(/"avg_effort" averages effort: an average is not additive/);
    expect(cases.get('wnd_desk/index')!.excluded!.reason).toMatch(/"effort_index" is derived \(ratio of avg_effort, ticket_count\), and its operand "avg_effort" averages effort/);
    expect(cases.get('wnd_desk/nested')!.excluded!.reason).toMatch(/its operand "closed_rate" is itself derived/);
    expect(cases.get('wnd_desk/distinct')!.excluded!.reason).toMatch(/"distinct_effort" counts the distinct values of effort/);
    expect(cases.get('wnd_desk/users')!.excluded).toMatchObject({ kind: 'object-undeclared' });
  });

  it('names a dataset the app does not declare, and a dashboard that does not parse', () => {
    const config = {
      ...source,
      dashboards: [
        { name: 'wnd_lost', label: 'Lost', dateRange: { field: 'opened_at' }, widgets: [{ id: 'lost', type: 'metric', dataset: 'nope_metrics', values: ['n'] }] },
        { name: 'wnd_bad', label: 'Bad', dateRange: { field: 'opened_at', defaultRange: 'last_60_days' }, widgets: [] },
      ],
    };
    const cases = deriveDashboardWindowCases(config);
    expect(cases.find((c) => c.widget === 'lost')!.excluded).toMatchObject({ kind: 'dataset-undeclared' });
    expect(cases.find((c) => c.dashboard === 'wnd_bad')!.excluded!.reason).toMatch(/^the dashboard does not parse under the spec's DashboardSchema \(dateRange\.defaultRange/);
  });
});

describe('runDashboardWindowProofs — the fixture app', () => {
  let stack: VerifyStack;
  let report: DashboardWindowReport;
  const app = defineStack(source as never) as unknown as typeof source;

  beforeAll(async () => {
    stack = await bootStack(app as never);
    const token = await stack.signIn();
    wallClockAtMidnight();
    report = await onFrozenClock(() => runDashboardWindowProofs(stack, token, app));
  }, BOOT_TIMEOUT + RUN_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  it("hands each preset the spec's macro window and resolves it with the platform's resolver", () => {
    expect(report.door).toBe('rest');
    expect(report.timezone).toBe('UTC');
    expect(report.presets.map((p) => p.preset)).toEqual([...DATE_RANGE_PRESETS]);
    const byPreset = new Map(report.presets.map((p) => [p.preset, p]));
    expect(byPreset.get('last_7_days')!.condition).toEqual({ $gte: '{7_days_ago}', $lte: '{today}' });
    expect(byPreset.get('this_month')!.condition).toEqual({ $gte: '{month_start}', $lte: '{month_end}' });
    for (const p of report.presets) expect(p.resolved.$gte).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('proves every bound count widget under every preset, on a datetime and a date field', () => {
    for (const widget of PROVEN) {
      const r = widgetOf(report, widget);
      expect(r.status, `${widget}\n${formatDashboardWindowReport(report)}`).toBe('proven');
      for (const m of r.measures.filter((x) => x.status === 'probed')) {
        expect(m.presets.map((p) => p.outcome)).toEqual(DATE_RANGE_PRESETS.map(() => 'held'));
        // The control leg held: with no window the widget counted every fixture row.
        expect(m.unwindowed!.answered).toBe(m.days!.length);
        expect(m.inert).toBe(false);
        expect(m.narrowing).toEqual([]);
        // Each preset selects some fixture rows, and leaves the day before its first out.
        for (const p of m.presets) {
          expect(p.expected).toBeGreaterThan(0);
          expect(p.expected).toBeLessThan(m.days!.length);
        }
      }
    }
    expect(widgetOf(report, 'open_tickets').fieldType).toBe('datetime');
    // The closed tickets meet the app's own rule only with every synthesized field.
    expect(widgetOf(report, 'closed_tickets').measures[0]!.fixture).toBe('every-field');
    expect(widgetOf(report, 'open_tickets').measures[0]!.fixture).toBe('smallest');
    expect(widgetOf(report, 'due_window').fieldType).toBe('date');
    expect(widgetOf(report, 'all_tickets').fieldType).toBe('datetime');
    // A derived measure shows its operands' value, which its answer carries beside it.
    const rate = widgetOf(report, 'rate').measures[0]!;
    expect(rate.fixture).toBe('every-field');
    for (const p of rate.presets) expect(p.shown).toBeGreaterThan(0);
  });

  it('names every widget outside the population, with its reason', () => {
    expect(widgetOf(report, 'trend').status).toBe('unbound');
    const excluded = (w: string) => [widgetOf(report, w).status, widgetOf(report, w).excludedKind];
    expect(excluded('effort')).toEqual(['excluded', 'no-count-measure']);
    expect(excluded('index')).toEqual(['excluded', 'no-count-measure']);
    expect(excluded('nested')).toEqual(['excluded', 'no-count-measure']);
    expect(excluded('distinct')).toEqual(['excluded', 'no-count-measure']);
    expect(excluded('recent')).toEqual(['excluded', 'filter-unmodelled']);
    expect(widgetOf(report, 'recent').reason).toMatch(/a condition on opened_at, the field the window lands on/);
    expect(excluded('either')).toEqual(['excluded', 'filter-unmodelled']);
    expect(widgetOf(report, 'either').reason).toMatch(/the operator \$or/);
    expect(excluded('not_x')).toEqual(['excluded', 'filter-unmodelled']);
    expect(widgetOf(report, 'not_x').reason).toMatch(/on subject, which declares no options to choose from/);
    expect(excluded('by_subject')).toEqual(['excluded', 'field-type']);
    expect(excluded('ghost')).toEqual(['excluded', 'field-missing']);
    expect(excluded('users')).toEqual(['excluded', 'object-undeclared']);
    // The non-count measure beside a probed one is counted, not probed.
    expect(widgetOf(report, 'mixed').measures.map((m) => `${m.measure} ${m.status}`)).toEqual(['ticket_count probed', 'avg_effort excluded']);
  });

  it('counts every dashboard, widget, measure and window', () => {
    expect(report.summary).toEqual({
      dashboards: { declared: 3, windowed: 2, notWindowed: 1, excluded: 0 },
      widgets: { total: 30, unbound: 1, excluded: 11, probed: 18, proven: 18, contradicted: 0, failed: 0, inconclusive: 0 },
      excludedBy: { 'no-count-measure': 4, balance: 1, 'filter-unmodelled': 3, 'field-type': 1, 'field-missing': 1, 'object-undeclared': 1 },
      // 12 counts, 4 sums (one beside a count, one with the opposite sign), 3 derived (a ratio and a difference of counts, a ratio over a sum).
      measures: { probed: 19, excluded: 2, excludedBy: { 'not-a-count': 1, balance: 1 } },
      probes: 19 * DATE_RANGE_PRESETS.length,
      held: 19 * DATE_RANGE_PRESETS.length,
      blank: 0,
      contradictions: 0,
      faults: 0,
      notRun: 0,
      inert: 0,
      narrowing: 0,
      hardFailures: 0,
    });
  });
});

// ── The controls ────────────────────────────────────────────────────────────

const controlSource = {
  manifest: { id: 'com.example.dashboard-window-controls', namespace: 'wnc', version: '0.0.1', type: 'app', name: 'Dashboard Window Controls' },
  objects: [
    {
      name: 'wnc_case',
      label: 'Case',
      fields: {
        subject: { type: 'text', label: 'Subject', required: true },
        opened_at: { type: 'datetime', label: 'Opened at' },
        logged_at: { type: 'datetime', label: 'Logged at' },
        audited_at: { type: 'datetime', label: 'Audited at', internal: true },
        closed_at: { type: 'datetime', label: 'Closed at' },
        hours: { type: 'number', label: 'Hours' },
        flagged: { type: 'boolean', label: 'Flagged' },
      },
    },
  ],
  datasets: [
    {
      name: 'case_metrics',
      label: 'Cases',
      object: 'wnc_case',
      dimensions: [],
      measures: [
        { name: 'case_count', label: 'Cases', aggregate: 'count' },
        { name: 'hours_total', label: 'Hours', aggregate: 'sum', field: 'hours' },
        { name: 'flagged_count', label: 'Flagged', aggregate: 'count', filter: { flagged: true } },
        { name: 'flagged_share', label: 'Flagged share', derived: { op: 'ratio', of: ['flagged_count', 'case_count'] } },
      ],
    },
  ],
  dashboards: [
    {
      name: 'wnc_board',
      label: 'Board',
      dateRange: { field: 'opened_at', defaultRange: 'last_90_days' },
      widgets: [
        { id: 'cases', type: 'metric', dataset: 'case_metrics', values: ['case_count'] },
        { id: 'logged', type: 'metric', dataset: 'case_metrics', values: ['case_count'], filterBindings: { dateRange: 'logged_at' } },
        { id: 'audited', type: 'metric', dataset: 'case_metrics', values: ['case_count'], filterBindings: { dateRange: 'audited_at' } },
        { id: 'hours', type: 'metric', dataset: 'case_metrics', values: ['hours_total'] },
        { id: 'share', type: 'metric', dataset: 'case_metrics', values: ['flagged_share'] },
        // On a field the plugin leaves alone: the derived-value control (below).
        { id: 'tampered', type: 'metric', dataset: 'case_metrics', values: ['flagged_share'], filterBindings: { dateRange: 'closed_at' } },
      ],
    },
  ],
  hooks: [
    {
      // An app hook stamping `logged_at` itself on every insert.
      name: 'wnc_stamp_logged',
      object: 'wnc_case',
      events: ['beforeInsert'],
      handler: async (ctx: { input: Record<string, unknown> }) => {
        ctx.input.logged_at = '2020-01-01T00:00:00.000Z';
      },
    },
  ],
};

/** `filter` with every condition on `field` removed, at any depth of `$and`. */
function without(filter: unknown, field: string): unknown {
  if (Array.isArray(filter)) return filter.map((f) => without(f, field));
  if (!filter || typeof filter !== 'object') return filter;
  return Object.fromEntries(Object.entries(filter as Record<string, unknown>).filter(([k]) => k !== field).map(([k, v]) => [k, without(v, field)]));
}
const mentions = (filter: unknown, field: string): boolean => JSON.stringify(filter ?? {}).includes(`"${field}"`);

/**
 * The app's own plugin, as `os serve` and `bootStack` compose it: an aggregate
 * middleware on `wnc_case` (the engine's published seam, `registerMiddleware`,
 * read by `ctx.operation === 'aggregate'` and `ctx.ast.where`) that does what
 * a broken storage path would — `drop` removes the window's condition from the
 * query (every row passes the window), `zero` makes a windowed query match no
 * row (the window zeroes the widget).
 */
const windowBreaker = (mode: 'drop' | 'zero') => ({
  name: `com.example.wnc.window-${mode}`,
  version: '1.0.0',
  init: async () => {},
  start: async (ctx: { getService: (name: string) => any }) => {
    ctx.getService('objectql').registerMiddleware(async (op: { operation: string; ast?: { where?: unknown } }, next: () => Promise<void>) => {
      if (op.operation === 'aggregate' && op.ast && mentions(op.ast.where, 'opened_at')) {
        op.ast.where = mode === 'drop' ? without(op.ast.where, 'opened_at') : { $and: [op.ast.where, { subject: '__no_row__' }] };
      }
      await next();
    }, { object: 'wnc_case' });
  },
});

/**
 * The derived-value control: the door as `stack` answers it, except that a
 * `flagged_share` windowed on `closed_at` comes back as half the ratio its own
 * operands make — a derived value computed from something other than the
 * operands the answer carries beside it. The operands are left as answered.
 */
function tamperingDerived(stack: VerifyStack): VerifyStack {
  return {
    ...stack,
    apiAs: async (...args: Parameters<VerifyStack['apiAs']>) => {
      const res = await stack.apiAs(...args);
      const selection = (args[3] as { selection?: { measures?: string[]; runtimeFilter?: unknown } } | undefined)?.selection;
      if (!selection?.measures?.includes('flagged_share') || !mentions(selection.runtimeFilter, 'closed_at') || res.status !== 200) return res;
      const body = (await res.json()) as { rows: Array<Record<string, unknown>> };
      for (const row of body.rows) if (typeof row.flagged_share === 'number') row.flagged_share = row.flagged_share / 2;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  };
}

describe.each(['drop', 'zero'] as const)("NEGATIVE CONTROL — an app plugin that keeps the window from storage (%s)", (mode) => {
  let stack: VerifyStack;
  let report: DashboardWindowReport;
  const app = defineStack({ ...controlSource, plugins: [windowBreaker(mode)] } as never) as unknown as typeof controlSource;

  beforeAll(async () => {
    stack = await bootStack(app as never);
    const token = await stack.signIn();
    wallClockAtMidnight();
    report = await onFrozenClock(() => runDashboardWindowProofs(tamperingDerived(stack), token, app));
  }, BOOT_TIMEOUT + RUN_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  it('is found, under every preset', () => {
    const r = widgetOf(report, 'cases');
    expect(r.status, formatDashboardWindowReport(report)).toBe('contradicted');
    const m = r.measures[0]!;
    // The control leg holds: with no window the bridge counts every fixture row.
    expect(m.unwindowed!.answered).toBe(m.days!.length);
    if (mode === 'drop') {
      expect(m.presets.map((p) => p.outcome)).toEqual(DATE_RANGE_PRESETS.map(() => 'contradicted'));
      expect(m.presets.every((p) => p.answered === m.days!.length)).toBe(true);
      expect(m.presets[0]!.detail).toMatch(/^the window counted \d+ fixture row\(s\), and it selects \d+ \(wider\)$/);
      expect(m.inert).toBe(true);
    } else {
      expect(m.presets.map((p) => p.outcome)).toEqual(DATE_RANGE_PRESETS.map(() => 'blank'));
      expect(m.inert).toBe(false);
    }
    expect(formatDashboardWindowReport(report)).toContain('✗ wnc_board/cases (wnc_case.opened_at, datetime)  CONTRADICTED');
  });

  it('is found on a sum, and on a derived ratio through its operands', () => {
    for (const widget of ['hours', 'share']) {
      const r = widgetOf(report, widget);
      expect(r.status, `${widget}\n${formatDashboardWindowReport(report)}`).toBe('contradicted');
      const m = r.measures[0]!;
      expect(m.unwindowed!.answered).toBe(m.days!.length);
      if (mode === 'drop') {
        expect(m.presets.map((p) => p.outcome)).toEqual(DATE_RANGE_PRESETS.map(() => 'contradicted'));
        expect(m.presets.every((p) => p.answered === m.days!.length)).toBe(true);
        expect(m.inert).toBe(true);
      } else {
        expect(m.presets.map((p) => p.outcome)).toEqual(DATE_RANGE_PRESETS.map(() => 'blank'));
      }
    }
    expect(widgetOf(report, 'hours').measures[0]!.presets[0]!.detail).toMatch(
      mode === 'drop' ? /^the window counted \d+ fixture row\(s\) \(a sum of \d+ at 7 per row\), and it selects \d+ \(wider\)$/ : /^the widget showed nothing/,
    );
    if (mode === 'drop') {
      expect(widgetOf(report, 'share').measures[0]!.presets[0]!.detail).toMatch(/^the window counted \d+ fixture row\(s\) in flagged_count, and it selects \d+ \(wider\)$/);
    }
  });

  it('DERIVED-VALUE CONTROL — a derived value that is not the op over its operands is contradicted, while they hold', () => {
    const m = widgetOf(report, 'tampered').measures[0]!;
    expect(widgetOf(report, 'tampered').status).toBe('contradicted');
    // Every operand took in exactly the rows each window selects…
    expect(m.presets.every((p) => p.answered === p.expected)).toBe(true);
    // …and the value shown is not the ratio they make.
    expect(m.presets.map((p) => p.outcome)).toEqual(DATE_RANGE_PRESETS.map(() => 'contradicted'));
    expect(m.presets[0]!.detail).toMatch(/^the widget shows flagged_share = [\d.]+ where its operands in the same row \(flagged_count = \d+, case_count = \d+\) make [\d.]+$/);
    expect(report.summary.hardFailures).toBe(4);
  });

  it("ATTRIBUTION CONTROL — a hook rewriting the window's field makes the probe not run, never contradicted", () => {
    const r = widgetOf(report, 'logged');
    expect(r.status).toBe('inconclusive');
    expect(r.reason).toMatch(/reads back logged_at = "2020-01-01T00:00:00\.000Z", not \d{4}-\d{2}-\d{2}T12:00:00\.000Z: something rewrote it on write/);
    expect(r.measures[0]!.presets.every((p) => p.outcome === 'not-run')).toBe(true);
    // A column the read does not return (`internal: true`) is not called rewritten: it is unconfirmed.
    const audited = widgetOf(report, 'audited');
    expect(audited.status).toBe('inconclusive');
    expect(audited.reason).toMatch(/reads back no audited_at \(the read does not return that field\), so what was written there cannot be confirmed$/);
    expect(report.summary.widgets).toMatchObject({ contradicted: 4, inconclusive: 2, proven: 0 });
  });
});

// ── The day turn ────────────────────────────────────────────────────────────

const dayTurnSource = {
  manifest: { id: 'com.example.dashboard-window-day-turn', namespace: 'wnt', version: '0.0.1', type: 'app', name: 'Dashboard Window Day Turn' },
  objects: [
    { name: 'wnt_case', label: 'Case', fields: { subject: { type: 'text', label: 'Subject', required: true }, opened_at: { type: 'datetime', label: 'Opened at' } } },
  ],
  datasets: [{ name: 'turn_metrics', label: 'Cases', object: 'wnt_case', dimensions: [], measures: [{ name: 'case_count', label: 'Cases', aggregate: 'count' }] }],
  dashboards: [
    {
      name: 'wnt_board',
      label: 'Board',
      dateRange: { field: 'opened_at', defaultRange: 'last_7_days' },
      widgets: [{ id: 'cases', type: 'metric', dataset: 'turn_metrics', values: ['case_count'] }],
    },
  ],
};

const DAY_MS = 86_400_000;
const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);

describe("THE DAY TURN — a run that crosses UTC midnight between its start and a measure's probe", () => {
  let stack: VerifyStack;
  let report: DashboardWindowReport;
  const app = defineStack(dayTurnSource as never) as unknown as typeof dayTurnSource;

  beforeAll(async () => {
    stack = await bootStack(app as never);
    const token = await stack.signIn();
    // On the frozen clock (`onFrozenClock`), moved one day on the run's first
    // door call: the measure's control leg, which falls between the run's
    // start (where the presets resolve) and the measure's read of its day.
    let turned = false;
    const turning: VerifyStack = {
      ...stack,
      apiAs: (...args: Parameters<VerifyStack['apiAs']>) => {
        if (!turned) {
          turned = true;
          vi.setSystemTime(Date.now() + DAY_MS);
        }
        return stack.apiAs(...args);
      },
    };
    report = await onFrozenClock(() => runDashboardWindowProofs(turning, token, app));
  }, BOOT_TIMEOUT + RUN_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  it('does not run the measure, never contradicts it, and writes no fixture', () => {
    const r = widgetOf(report, 'cases');
    expect(r.status, formatDashboardWindowReport(report)).toBe('inconclusive');
    const m = r.measures[0]!;
    expect(m.status).toBe('probed');
    expect(m.presets.map((p) => p.outcome)).toEqual(DATE_RANGE_PRESETS.map(() => 'not-run'));
    // Stopped before a fixture day was chosen: nothing was written.
    expect(m.days).toBeUndefined();
    // The detail names both days: the one the run started on, and the next.
    const startDay = report.presets.find((p) => p.preset === 'today')!.resolved.$gte as string;
    expect(m.presets[0]!.detail).toContain(startDay);
    expect(m.presets[0]!.detail).toContain(nextDay(startDay));
    expect(report.summary).toMatchObject({ contradictions: 0, hardFailures: 0, notRun: DATE_RANGE_PRESETS.length });
  });
});
