// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #34274 — `flows.resume` carries the envelope's `userMessage` on the
 * `VerifyRefusal` it throws for a failed screen-flow submit.
 *
 * Since #33214 a hook's catalogued refusal sentence is the end-user text of a
 * failed run, served at the envelope's top level as `userMessage` (ruling B′
 * on #24914), while `message` holds the run's diagnostic. The handle used to
 * copy `code`, `status` and `details` only, so a test could pin that sentence
 * over raw REST alone. Read here off the real door: a screen flow whose
 * `create_record` after the screen meets the hook's refusal, resumed through
 * the handle and, as the control, through `stack.api` with the same input.
 *
 * ⚠️ Resolves `@objectstack/runtime` and `@objectstack/service-automation`
 * through their BUILT `dist/`: rebuild both before trusting a run.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { defineStack } from '@objectstack/spec';
import type { Flow } from '@objectstack/spec/automation';

import { bootStack, type VerifyStack } from './harness.js';
import { isVerifyRefusal, type FlowRun } from './handle.js';
// The boot's dynamic loads, paid at collection rather than inside a clocked case.
import '@objectstack/service-datasource';
import '@objectstack/service-automation';

const BOOT_TIMEOUT = 120_000;

const OBJECT = 'frum_plan';
const FLOW = 'frum_name_plan';
const SENTENCE = 'This plan exceeds the credit limit.';

const plan = {
  name: OBJECT,
  label: 'Plan',
  pluralLabel: 'Plans',
  sharingModel: 'public_read_write',
  fields: { name: { name: 'name', type: 'text', label: 'Name', required: true } },
};

/** start → screen (pauses) → create_record(name from the screen) → end. */
const flow = {
  name: FLOW,
  label: 'Name a plan',
  type: 'screen',
  status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'ask',
      type: 'screen',
      label: 'Name',
      config: { title: 'Name the plan', fields: [{ name: 'plan_name', label: 'Plan name', type: 'text', required: true }] },
    },
    {
      id: 'write',
      type: 'create_record',
      label: 'Write',
      config: { objectName: OBJECT, fields: { name: { dialect: 'cel', source: 'plan_name' } } },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ask' },
    { id: 'e2', source: 'ask', target: 'write' },
    { id: 'e3', source: 'write', target: 'end' },
  ],
} as unknown as Flow;

const fixtureStack = defineStack({
  manifest: {
    id: 'com.objectstack.verify.flows-resume-user-message',
    namespace: 'frum',
    version: '0.0.0',
    type: 'app',
    name: 'Flows Resume User Message Fixture',
  },
  requires: ['automation'],
  objects: [plan],
  flows: [flow],
  hooks: [
    {
      name: 'frum_plan_gate',
      object: OBJECT,
      events: ['beforeInsert'],
      handler: async (ctx: { input: Record<string, unknown> }) => {
        if (ctx.input.name === 'over') throw Object.assign(new Error('internal'), { code: 'CREDIT_LIMIT' });
      },
      refusals: { CREDIT_LIMIT: { message: SENTENCE } },
    },
  ],
} as never);

let stack: VerifyStack;
let admin: string;

beforeAll(async () => {
  stack = await bootStack(fixtureStack as never, { automation: true });
  admin = await stack.signIn();
}, BOOT_TIMEOUT);

afterAll(async () => {
  await stack?.stop().catch(() => undefined);
});

/** A fresh paused run of the screen flow. */
async function paused(): Promise<FlowRun> {
  const run = await stack.flows.run(FLOW, {}, { as: admin });
  expect(run.status).toBe('paused');
  return run;
}

describe('#34274: flows.resume carries the userMessage the resume door serves', () => {
  it('control: the REST resume door answers 400 FLOW_FAILED with the hook\'s sentence as userMessage', async () => {
    const run = await paused();
    const res = await stack.api(`/automation/${FLOW}/runs/${run.runId}/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` },
      body: JSON.stringify({ inputs: { plan_name: 'over' } }),
    });
    const body = (await res.json()) as any;
    expect(res.status).toBe(400);
    expect(body.error?.code).toBe('FLOW_FAILED');
    expect(body.error?.userMessage).toBe(SENTENCE);
    expect(body.error?.message).not.toBe(SENTENCE);
  });

  it('the handle\'s VerifyRefusal carries the same userMessage beside code and status', async () => {
    const run = await paused();
    let error: unknown;
    try {
      await stack.flows.resume(run, { plan_name: 'over' }, { as: admin });
    } catch (e) {
      error = e;
    }
    expect(isVerifyRefusal(error)).toBe(true);
    const refusal = error as { code: string; status: number; userMessage?: string; message: string };
    expect(refusal.code).toBe('FLOW_FAILED');
    expect(refusal.status).toBe(400);
    expect(refusal.userMessage).toBe(SENTENCE);
    // `message` stays the run's diagnostic, as the door serves it.
    expect(refusal.message).not.toBe(SENTENCE);
  });
});
