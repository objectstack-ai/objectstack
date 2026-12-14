// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';

import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine } from './engine.js';

/**
 * End-to-end coverage for the #1928 production wiring: `AutomationServicePlugin`
 * must, at `start()`, bridge the engine's object-schema resolver to the live
 * `objectql.registry.getObject`. The engine-level tests set the resolver by
 * hand; this proves the PLUGIN actually wires it from a real service and that a
 * flow registered through the running kernel gets the schema-aware advisory.
 *
 * A minimal fake `objectql` plugin supplies `registry.getObject` — the exact
 * seam the plugin consumes. Bootstrap runs every `init()` before any `start()`,
 * so the service is present when automation's `start()` looks it up.
 */
function fakeObjectqlPlugin(): Plugin {
  return {
    name: 'fake-objectql',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      (ctx as unknown as { registerService(name: string, svc: unknown): void }).registerService('objectql', {
        registry: {
          getObject: (name: string) =>
            name === 'crm_opportunity'
              ? {
                  name,
                  fields: {
                    amount: { type: 'currency' },
                    title: { type: 'text' },
                    is_active: { type: 'boolean' },
                    stage: { type: 'select' },
                  },
                }
              : undefined,
        },
      });
    },
  };
}

const oppFlow = (condition: string) => ({
  name: 'opp_flow',
  label: 'Opportunity Flow',
  type: 'record_change',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'crm_opportunity' } },
    { id: 'check', type: 'decision', label: 'Check', config: { condition } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'check' },
    { id: 'e2', source: 'check', target: 'end' },
  ],
});

describe('AutomationServicePlugin — object-schema resolver wired end-to-end (#1928)', () => {
  let kernel: LiteKernel;
  let engine: AutomationEngine;
  let stdout: string[];
  let stdoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    stdout = [];
    // `warn` logs go to process.stdout (non-error level); capture without
    // forwarding so we can assert on the registration advisory.
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      stdout.push(String(chunk));
      return true;
    }) as never);
    kernel = new LiteKernel();
    kernel.use(fakeObjectqlPlugin());
    kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    engine = kernel.getService('automation') as AutomationEngine;
  });

  afterEach(async () => {
    stdoutSpy.mockRestore();
    await kernel.shutdown();
  });

  it('bridges the resolver to objectql.registry.getObject (fields + types)', () => {
    const resolver = (engine as unknown as { collaborators: { objectSchemaResolver: ((n: string) => unknown) | null } })
      .collaborators.objectSchemaResolver;
    expect(typeof resolver).toBe('function');
    const schema = resolver!('crm_opportunity') as { fields: string[]; fieldTypes: Record<string, string> };
    expect(schema.fields.slice().sort()).toEqual(['amount', 'is_active', 'stage', 'title']);
    expect(schema.fieldTypes).toMatchObject({ amount: 'currency', title: 'text', is_active: 'boolean' });
    expect(resolver!('does_not_exist')).toBeUndefined();
  });

  it('emits a tier-4 advisory when a registered flow does arithmetic on a text field', () => {
    stdout.length = 0;
    expect(() => engine.registerFlow('opp_flow', oppFlow('title * 2 > 10'))).not.toThrow();
    const logged = stdout.join('');
    expect(logged).toMatch(/type mismatch/i);
    expect(logged).toMatch(/title/);
  });

  it('emits no schema advisory for a sound flow condition', () => {
    stdout.length = 0;
    engine.registerFlow('opp_flow_ok', oppFlow('stage == "won" && amount > 1000'));
    const logged = stdout.join('');
    expect(logged).not.toMatch(/type mismatch|did you mean|unknown field/i);
  });
});

// [#34662] `registerFlow` judges a flow CONDITION's schema-aware findings as an
// advisory it logs and never throws (#1928: registration stays strictly
// additive; the publish door is what refuses). The record-root date-text
// verdict reaches that advisory exactly as the bare name's does, because it is
// the same shared validator.
describe('registerFlow — a flow condition\'s record. / previous. date-text read is advised as its bare name is (#34662)', () => {
  let kernel: LiteKernel;
  let engine: AutomationEngine;
  let stdout: string[];
  let stdoutSpy: ReturnType<typeof vi.spyOn>;
  const loanFlow = (name: string, condition: string) => ({
    name,
    label: 'Overdue loan',
    type: 'record_change',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'library_loan', triggerType: 'record-after-update', condition } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  });

  beforeEach(async () => {
    stdout = [];
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      stdout.push(String(chunk));
      return true;
    }) as never);
    kernel = new LiteKernel();
    kernel.use({
      name: 'fake-objectql',
      version: '1.0.0',
      async init(ctx: PluginContext) {
        (ctx as unknown as { registerService(name: string, svc: unknown): void }).registerService('objectql', {
          registry: {
            getObject: (name: string) =>
              name === 'library_loan'
                ? { name, fields: { borrow_date: { type: 'date' }, picked_up_at: { type: 'datetime' } } }
                : undefined,
          },
        });
      },
    });
    kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    engine = kernel.getService('automation') as AutomationEngine;
  });

  afterEach(async () => {
    stdoutSpy.mockRestore();
    await kernel.shutdown();
  });

  it('logs the date-text advisory for record. and previous. as for the bare name, and registers', () => {
    for (const read of ['borrow_date', 'record.borrow_date', 'previous.borrow_date']) {
      stdout.length = 0;
      const name = `loan_${read.replace('.', '_')}`;
      expect(() => engine.registerFlow(name, loanFlow(name, `timestamp(${read}) < now()`)), read).not.toThrow();
      expect(stdout.join(''), read).toContain(`\`timestamp(${read})\` — \`${read}\` is a date field`);
    }
  });

  it('CONTROL: a datetime field under timestamp() is not advised', () => {
    for (const read of ['record.picked_up_at', 'previous.picked_up_at']) {
      stdout.length = 0;
      const name = `loan_${read.replace('.', '_')}`;
      expect(() => engine.registerFlow(name, loanFlow(name, `timestamp(${read}) < now()`)), read).not.toThrow();
      expect(stdout.join(''), read).not.toMatch(/is a date field/);
    }
  });
});

// [#34946] The record-root date-arithmetic verdict reaches `registerFlow`'s
// schema advisory exactly as the bare name's does (the same shared validator):
// logged, never thrown — the publish door is what refuses.
describe('registerFlow — a flow condition\'s record. / previous. date arithmetic is advised as its bare name is (#34946)', () => {
  let kernel: LiteKernel;
  let engine: AutomationEngine;
  let stdout: string[];
  let stdoutSpy: ReturnType<typeof vi.spyOn>;
  const loanFlow = (name: string, condition: string) => ({
    name,
    label: 'Loan due',
    type: 'record_change',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'library_loan', triggerType: 'record-after-update', condition } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  });

  beforeEach(async () => {
    stdout = [];
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      stdout.push(String(chunk));
      return true;
    }) as never);
    kernel = new LiteKernel();
    kernel.use({
      name: 'fake-objectql',
      version: '1.0.0',
      async init(ctx: PluginContext) {
        (ctx as unknown as { registerService(name: string, svc: unknown): void }).registerService('objectql', {
          registry: {
            getObject: (name: string) =>
              name === 'library_loan'
                ? { name, fields: { due_date: { type: 'date', required: true }, picked_up_at: { type: 'datetime', required: true } } }
                : undefined,
          },
        });
      },
    });
    kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    engine = kernel.getService('automation') as AutomationEngine;
  });

  afterEach(async () => {
    stdoutSpy.mockRestore();
    await kernel.shutdown();
  });

  it('logs the date-arithmetic advisory for record. and previous. as for the bare name, and registers', () => {
    for (const read of ['due_date', 'record.due_date', 'previous.due_date']) {
      stdout.length = 0;
      const name = `loan_${read.replace('.', '_')}`;
      expect(() => engine.registerFlow(name, loanFlow(name, `${read} + 1 > 5`)), read).not.toThrow();
      expect(stdout.join(''), read).toContain(`date arithmetic \`google.protobuf.Timestamp + int\` — \`${read}\` is a date`);
    }
  });

  it('CONTROL: an ordering of the date against today() is not advised', () => {
    for (const read of ['record.due_date', 'previous.due_date']) {
      stdout.length = 0;
      const name = `loan_${read.replace('.', '_')}`;
      expect(() => engine.registerFlow(name, loanFlow(name, `${read} < today()`)), read).not.toThrow();
      expect(stdout.join(''), read).not.toMatch(/date arithmetic/);
    }
  });
});

// [#38135] A start condition that compares a date field with `addDays(today(), N)`
// registers clean (as before) AND now runs. The business case: a flow on loans due
// within thirty days (`record.due_date < addDays(today(), 30)`), or due exactly
// tomorrow (`record.due_date == addDays(today(), 1)`). The run holds the date
// field as its `YYYY-MM-DD` text; the first spelling failed on every run, the
// second answered a silent `false` and the flow was skipped, while the
// `daysFromNow(N)` spellings fired.
describe('a start condition comparing a date field with addDays(today(), N) registers and fires (#38135)', () => {
  let kernel: LiteKernel;
  let engine: AutomationEngine;
  let stdout: string[];
  let stdoutSpy: ReturnType<typeof vi.spyOn>;
  let ran: number;
  const loanFlow = (name: string, condition: string) => ({
    name,
    label: 'Loan due',
    type: 'record_change',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'library_loan', triggerType: 'record-after-update', condition } },
      { id: 'mark', type: 'probe_mark', label: 'Mark' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'mark' }, { id: 'e2', source: 'mark', target: 'end' }],
  });

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-20T08:00:00Z'));
    stdout = [];
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      stdout.push(String(chunk));
      return true;
    }) as never);
    kernel = new LiteKernel();
    kernel.use({
      name: 'fake-objectql',
      version: '1.0.0',
      async init(ctx: PluginContext) {
        (ctx as unknown as { registerService(name: string, svc: unknown): void }).registerService('objectql', {
          registry: {
            getObject: (name: string) =>
              name === 'library_loan'
                ? { name, fields: { due_date: { type: 'date', required: true } } }
                : undefined,
          },
        });
      },
    });
    kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    engine = kernel.getService('automation') as AutomationEngine;
    ran = 0;
    engine.registerNodeExecutor({ type: 'probe_mark', async execute() { ran++; return { success: true }; } } as never);
  });

  afterEach(async () => {
    stdoutSpy.mockRestore();
    await kernel.shutdown();
    vi.useRealTimers();
  });

  /** Register the flow, run it on one loan row, and say what happened. */
  const fire = async (name: string, condition: string, due: string) => {
    expect(() => engine.registerFlow(name, loanFlow(name, condition)), condition).not.toThrow();
    ran = 0;
    const row = { id: 'loan_1', due_date: due };
    const result = await engine.execute(name, { object: 'library_loan', record: row, previous: row } as never);
    return { success: result.success, skipped: (result.output as { skipped?: boolean } | undefined)?.skipped === true, ran };
  };

  it('⭐ LIT — the addDays spellings fire on the loan they name, exactly as the daysFromNow spellings do', async () => {
    for (const [condition, control, due] of [
      ['record.due_date < addDays(today(), 30)', 'record.due_date < daysFromNow(30)', '2026-07-01'],
      ['addDays(today(), 30) > record.due_date', 'daysFromNow(30) > record.due_date', '2026-07-01'],
      ['record.due_date == addDays(today(), 1)', 'record.due_date == daysFromNow(1)', '2026-06-21'],
    ] as const) {
      const got = await fire('loan_add_days', condition, due);
      expect(got, condition).toEqual({ success: true, skipped: false, ran: 1 });
      expect(await fire('loan_days_from_now', control, due), control).toEqual(got);
    }
  });

  it('CONTROL — a loan outside the bound is skipped, not failed', async () => {
    expect(await fire('loan_late', 'record.due_date < addDays(today(), 30)', '2026-08-01'))
      .toEqual({ success: true, skipped: true, ran: 0 });
    expect(await fire('loan_not_tomorrow', 'record.due_date == addDays(today(), 1)', '2026-06-22'))
      .toEqual({ success: true, skipped: true, ran: 0 });
  });

  it('registerFlow accepts the spellings without a date advisory, as it accepts the today() one', () => {
    for (const condition of ['record.due_date < addDays(today(), 30)', 'record.due_date == addDays(today(), 1)', 'record.due_date < today()']) {
      stdout.length = 0;
      expect(() => engine.registerFlow('loan_advisory', loanFlow('loan_advisory', condition)), condition).not.toThrow();
      expect(stdout.join(''), condition).not.toMatch(/date arithmetic|is a date field/);
    }
  });
});
