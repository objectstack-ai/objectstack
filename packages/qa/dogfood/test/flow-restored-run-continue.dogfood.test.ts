// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A RESTORED RUN ONLY NEEDS TO BE CONTINUED. Through a real boot and the real
// trigger, resume, restore and screen doors:
//
//   • a flow calls a flow with a form, the form is answered, and the step after
//     the call fails; an operator puts the run back;
//   • the screen door shows no form for it. It says, on its 404, that the run
//     only needs to be continued;
//   • a resume that carries a changed answer goes on with the answer given
//     before, and names what it did not use.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import type { Flow } from '@objectstack/spec/automation';

const SYS = { isSystem: true } as const;
const CEL = (source: string) => ({ dialect: 'cel' as const, source });

const Claim = ObjectSchema.create({
  name: 'rrc_claim',
  sharingModel: 'public_read_write',
  label: 'Claim',
  pluralLabel: 'Claims',
  nameField: 'title',
  // A second claim of one title is what makes the step after the form fail.
  fields: { title: Field.text({ label: 'Title', required: true, unique: true }) },
});

const ask: Flow = {
  name: 'rrc_ask',
  label: 'Ask for the title',
  type: 'screen',
  status: 'active',
  runAs: 'user',
  variables: [{ name: 'title', type: 'text', isInput: false, isOutput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'form',
      type: 'screen',
      label: 'Title',
      config: { title: 'Title', fields: [{ name: 'title', label: 'Title', type: 'text', required: true }] },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'form' },
    { id: 'e2', source: 'form', target: 'end' },
  ],
} as Flow;

const submit: Flow = {
  name: 'rrc_submit',
  label: 'Submit a claim',
  type: 'screen',
  status: 'active',
  runAs: 'user',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'call', type: 'subflow', label: 'Ask', config: { flowName: 'rrc_ask', outputVariable: 'asked' } },
    {
      id: 'create',
      type: 'create_record',
      label: 'Create the claim',
      config: { objectName: 'rrc_claim', fields: { title: CEL('asked.title') } },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'call' },
    { id: 'e2', source: 'call', target: 'create' },
    { id: 'e3', source: 'create', target: 'end' },
  ],
} as Flow;

const restoredRunStack = defineStack({
  manifest: { id: 'com.dogfood.restored-run-continue', namespace: 'rrc', version: '0.0.0', type: 'app', name: 'Restored run' },
  objects: [Claim],
  flows: [ask, submit],
});

describe('objectstack verify RESTORED RUN: shows no form, and tells the caller an answer was not used', () => {
  let stack: VerifyStack;
  let ql: any;
  let token: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await stack.apiAs(token, method, `/automation/rrc_submit/${path}`, body);
    return { status: response.status, body: (await response.json()) as any };
  };
  const titles = async () => (await ql.find('rrc_claim', { where: {}, context: SYS })).map((row: any) => row.title);

  beforeAll(async () => {
    stack = await bootStack(restoredRunStack as never, { automation: true });
    token = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 120_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('goes on with the answer given before, once the operator put it back', async () => {
    const blocker = await ql.insert('rrc_claim', { title: 'Taxi' }, { context: SYS });
    const started = await call('POST', 'trigger', { params: {} });
    expect(started.body.data, JSON.stringify(started.body)).toMatchObject({ status: 'paused', screen: { nodeId: 'form' } });
    const run = `runs/${started.body.data.runId}`;

    // The run is waiting for an answer: its form is served.
    expect(await call('GET', `${run}/screen`)).toMatchObject({ status: 200, body: { data: { screen: { nodeId: 'form' } } } });
    const failed = await call('POST', `${run}/resume`, { inputs: { title: 'Taxi' }, screenNodeId: 'form' });
    expect(failed, JSON.stringify(failed.body)).toMatchObject({ status: 400, body: { error: { details: { repairable: true } } } });

    await ql.delete('rrc_claim', { where: { id: blocker.id }, context: SYS });
    const restored = await call('POST', `${run}/restore-suspension`, {});
    expect(restored, JSON.stringify(restored.body)).toMatchObject({ status: 200, body: { data: { restored: true } } });

    const shown = await call('GET', `${run}/screen`);
    expect(shown).toMatchObject({ status: 404, body: { error: { details: { readyToContinue: true } } } });

    const done = await call('POST', `${run}/resume`, { inputs: { title: 'Train' }, screenNodeId: 'form' });
    expect(done, JSON.stringify(done.body)).toMatchObject({ status: 200, body: { data: { success: true, unusedAnswer: { variables: ['title'] } } } });
    expect(await titles()).toEqual(['Taxi']);
  }, 60_000);
});
