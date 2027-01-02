// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `try_catch` node's catch region reads the sentence of the refusal it
 * handles: `$error` carries the last attempt's `userMessage` and
 * `innerRefusal`, the members a failed run answers, and neither on a crash.
 *
 * The real stack: ObjectKernel, ObjectQLPlugin over driver-sql on
 * better-sqlite3 `:memory:`, and the real AutomationEngine. The hook throws
 * what the sandbox runner throws for a hook body.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionDeniedError } from '@objectstack/plugin-security';
import { TryCatchErrorValueSchema, type TryCatchErrorValue } from '@objectstack/spec/automation';
import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine } from './engine.js';

const deal = {
  name: 'tcr_deal',
  label: 'Deal',
  tenancy: { enabled: false },
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' },
    amount: { name: 'amount', label: 'Amount', type: 'number' },
    stage: {
      name: 'stage', label: 'Stage', type: 'select',
      options: [{ label: 'New', value: 'new' }, { label: 'Won', value: 'won' }, { label: 'Lost', value: 'lost' }],
    },
  },
  validations: [
    { type: 'script', name: 'not_negative', message: 'An amount cannot be negative.', condition: 'record.amount < 0', fields: ['amount'] },
    { type: 'state_machine', name: 'stages', field: 'stage', message: 'A new deal is not lost directly.', transitions: { new: ['won'], won: [], lost: [] } },
  ],
};

/** What the sandbox runner throws for a hook body whose own throw reads `inner`. */
const sandboxed = (inner: string, wrapped: string, declared: Record<string, unknown> = {}) =>
  Object.assign(new Error(`hook 'guard' threw: ${wrapped}`), { name: 'SandboxError', innerMessage: inner, ...declared });

/** The expression `content/docs/automation/flows.mdx` shows. */
const REASON = "has(caught.userMessage) ? caught.userMessage : !has(caught.innerRefusal) ? 'This record could not be saved.' : caught.innerRefusal.code == 'PERMISSION_DENIED' ? 'You may not change this record.' : caught.innerRefusal.message";

const flow = (name: string, fields: Record<string, unknown>, retry?: Record<string, unknown>) => ({
  name, label: name, type: 'autolaunched', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'guard', type: 'try_catch', label: 'Guard',
      config: {
        errorVariable: 'caught',
        ...(retry ? { retry } : {}),
        try: { nodes: [{ id: 'write', type: 'update_record', label: 'Write', config: { objectName: 'tcr_deal', filter: { id: 'd1' }, fields } }], edges: [] },
        catch: {
          nodes: [
            { id: 'reason', type: 'assignment', label: 'Reason', config: { assignments: { reason: { dialect: 'cel', source: REASON } } } },
            { id: 'peek', type: 'peek', label: 'Peek' },
          ],
          edges: [{ id: 'c1', source: 'reason', target: 'peek' }],
        },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'guard' }, { id: 'e2', source: 'guard', target: 'end' }],
});

describe('a catch region reads the refusal its try region met', () => {
  let kernel: ObjectKernel;
  let automation: AutomationEngine;
  let seen: Array<{ caught: TryCatchErrorValue; reason: unknown }> = [];
  let hookCalls = 0;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
    });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.bootstrap();

    const ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');
    ql.registry.registerObject(deal as any, 'try-catch-refusal-test', 'try-catch-refusal-test');
    await ql.syncSchemas();
    await ql.insert('tcr_deal', { id: 'd1', name: 'Acme', amount: 100, stage: 'new' }, { context: { isSystem: true } });
    ql.registerHook('beforeUpdate', async (ctx: any) => {
      hookCalls += 1;
      const crash = () => sandboxed('TypeError: not a function', 'TypeError: not a function');
      switch (ctx.input?.data?.name ?? ctx.input?.name) {
        case 'marked':
          throw sandboxed('BEACON_LOCKED', 'Error: BEACON_LOCKED', { status: 409, userMessage: 'Beacon is locked.' });
        case 'plain':
          throw sandboxed('Beacon is closed.', 'Error: Beacon is closed.');
        case 'crash':
          throw crash();
        case 'not_permitted':
          throw new PermissionDeniedError("[Security] Access denied: operation 'update' on object 'tcr_deal' is not permitted");
        case 'crash_then_refused':
          throw hookCalls === 1 ? crash() : sandboxed('Beacon is closed.', 'Error: Beacon is closed.');
        case 'refused_then_crash':
          throw hookCalls === 1 ? sandboxed('Beacon is closed.', 'Error: Beacon is closed.') : crash();
      }
    }, { object: 'tcr_deal' });
    automation.registerNodeExecutor({
      type: 'peek',
      async execute(_node, variables) {
        seen.push({ caught: variables.get('caught') as TryCatchErrorValue, reason: variables.get('reason') });
        return { success: true };
      },
    });
  }, 30_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  const run = async (name: string, fields: Record<string, unknown>, retry?: Record<string, unknown>) => {
    seen = [];
    hookCalls = 0;
    automation.registerFlow(name, flow(name, fields, retry) as never);
    const result = await automation.execute(name, {});
    expect(result.success).toBe(true);
    expect(seen).toHaveLength(1);
    // The binding is the declared shape: nothing in it is stripped or refused.
    expect(TryCatchErrorValueSchema.parse(seen[0]!.caught)).toEqual(seen[0]!.caught);
    return seen[0]!;
  };

  it('a hook that marked a sentence: `userMessage` is that sentence, and `message` keeps the technical text', async () => {
    const { caught, reason } = await run('tcr_marked', { name: 'marked' });
    expect(caught.userMessage).toBe('Beacon is locked.');
    expect(caught.innerRefusal).toEqual({ code: 'HOOK_ABORTED', message: 'BEACON_LOCKED' });
    expect(caught.message).toBe("Node 'write' failed: update_record(tcr_deal) failed: hook 'guard' threw: Error: BEACON_LOCKED");
    expect(reason).toBe('Beacon is locked.');
  });

  it.each([
    ['a hook that throws its own sentence', 'tcr_plain', { name: 'plain' }, 'HOOK_ABORTED', 'Beacon is closed.'],
    ['a validation rule', 'tcr_rule', { amount: -1 }, 'VALIDATION_FAILED', 'An amount cannot be negative.'],
    ['a state machine', 'tcr_state', { stage: 'lost' }, 'VALIDATION_FAILED', 'A new deal is not lost directly.'],
  ])('%s: the sentence alone is `innerRefusal.message`, and no `userMessage` is made up', async (_label, name, fields, code, sentence) => {
    const { caught, reason } = await run(name, fields);
    expect(caught.innerRefusal).toEqual({ code, message: sentence });
    expect(caught).not.toHaveProperty('userMessage');
    expect(reason).toBe(sentence);
  });

  it('a permission refusal: the code tells it apart, so the flow shows its own sentence and not the diagnostic line', async () => {
    const { caught, reason } = await run('tcr_permission', { name: 'not_permitted' });
    expect(caught.innerRefusal?.code).toBe('PERMISSION_DENIED');
    expect(caught).not.toHaveProperty('userMessage');
    expect(reason).toBe('You may not change this record.');
  });

  it('a retry whose last attempt was refused carries that refusal, even after a crashed attempt', async () => {
    const { caught } = await run('tcr_retry_refused', { name: 'crash_then_refused' }, { maxRetries: 1, backoffMs: 0 });
    expect(hookCalls).toBe(2);
    expect(caught.innerRefusal).toEqual({ code: 'HOOK_ABORTED', message: 'Beacon is closed.' });
  });

  it('a crash carries neither, and none of the engine\'s own marks', async () => {
    const { caught, reason } = await run('tcr_crash', { name: 'crash' });
    expect(Reflect.ownKeys(caught)).toEqual(['nodeId', 'message']);
    expect(reason).toBe('This record could not be saved.');
  });

  it('a retry whose last attempt crashed carries neither, even after a refused attempt', async () => {
    const { caught } = await run('tcr_retry', { name: 'refused_then_crash' }, { maxRetries: 1, backoffMs: 0 });
    expect(hookCalls).toBe(2);
    expect(Reflect.ownKeys(caught)).toEqual(['nodeId', 'message']);
  });
});
