// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow works on a row a person sent only if that person may read it: the rule
 * for the items of a `map` step, on a booted stack and through its real doors.
 *
 * Each case runs twice, with a row the person may read (the control) and with
 * one they may not. The rows are told apart by their owner: the object is
 * private. What a single supplier's scope is, an agent's, a guest's and a run
 * parked before an upgrade are `map-item-records.test.ts` in
 * `@objectstack/service-automation`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

const CLAIM = 'mir_claim';
const BATCH = 'mir_batch';
const SYSTEM = { context: { isSystem: true } } as const;
const cel = (source: string) => ({ dialect: 'cel', source });
const START = { id: 'start', type: 'start', label: 'Start' };
const END = { id: 'end', type: 'end', label: 'End' };

const object = (name: string, fields: Record<string, unknown>) =>
  ObjectSchema.create({
    name, label: name, pluralLabel: name, sharingModel: 'private',
    fields: { name: Field.text({ label: 'Name', required: true }), ...fields },
  } as never);

/** Nodes in a row; an edge out of an approval takes its two branches. */
const flow = (name: string, nodes: any[], extra: Record<string, unknown> = {}) => {
  const all = [START, ...nodes, END];
  return {
    name, label: name, type: 'screen', status: 'active',
    variables: [{ name: 'items', type: 'list', isInput: true }],
    nodes: all,
    edges: all.slice(1).flatMap((node, i) => {
      const from = all[i]!;
      const edge = { id: `${from.id}_${node.id}`, source: from.id, target: node.id };
      return from.type === 'approval'
        ? [{ ...edge, label: 'approve' }, { id: `${from.id}_no`, source: from.id, target: 'end', label: 'reject' }]
        : [edge];
    }),
    ...extra,
  };
};
const each = (source: string, config: Record<string, unknown> = {}) => ({
  id: 'each', type: 'map', label: 'Each claim',
  config: { collection: cel(source), iteratorVariable: 'item', flowName: 'mir_review', itemObject: CLAIM, input: { who: cel('item.who') }, ...config },
});
const approval = (id: string, approvers: unknown[], config: Record<string, unknown> = {}) =>
  ({ id, type: 'approval', label: id, config: { approvers, behavior: 'first_response', lockRecord: false, ...config } });

const REVIEW = {
  name: 'mir_review', label: 'Review', type: 'autolaunched', status: 'active',
  variables: [{ name: 'who', type: 'text', isInput: true }],
  nodes: [
    START,
    { id: 'large', type: 'decision', label: 'Large?', config: { conditions: [{ label: 'large', expression: 'record.amount > 100' }, { label: 'small', expression: 'record.amount <= 100' }] } },
    approval('ask', [{ type: 'expression', value: 'vars.who' }]),
    END,
  ],
  edges: [
    { id: 'a', source: 'start', target: 'large' },
    { id: 'b', source: 'large', target: 'ask', condition: cel('record.amount > 100') },
    { id: 'c', source: 'large', target: 'end', condition: cel('record.amount <= 100') },
    { id: 'd', source: 'ask', target: 'end', label: 'approve' },
    { id: 'e', source: 'ask', target: 'end', label: 'reject' },
  ],
};
const ANN = 'mir-ann@verify.test';
const BEN = 'mir-ben@verify.test';
const SETTLE = flow('mir_settle', [
  { id: 'write', type: 'update_record', label: 'Write', config: { objectName: CLAIM, filter: { id: cel('record.id') }, fields: { name: 'settled' } } },
], { type: 'autolaunched', runAs: 'system', variables: [] });

/** Reads nothing but its input. */
const NOTE = flow('mir_note', [
  { id: 'write', type: 'create_record', label: 'Write', config: { objectName: BATCH, fields: { name: cel('vars.note') } } },
], { type: 'autolaunched', variables: [{ name: 'note', type: 'text', isInput: true }] });

const FLOWS = [
  REVIEW, SETTLE, NOTE, { ...NOTE, name: 'mir_note_as_system', runAs: 'system' },
  { ...REVIEW, name: 'mir_ask', nodes: [START, REVIEW.nodes[2], END], edges: [{ id: 'a', source: 'start', target: 'ask' }, ...REVIEW.edges.slice(3)] },
  flow('mir_start', [each('items')]),
  flow('mir_undeclared', [each('items', { itemObject: undefined })]),
  flow('mir_notes', [each('items', { flowName: 'mir_note', itemObject: undefined, input: { note: cel('item.note') } })]),
  flow('mir_hands_id', [each('items', { flowName: 'mir_note_as_system', itemObject: undefined, input: { note: cel('item.note'), about: cel('item.id') } })]),
  ...['mir_note_as_system', 'mir_ask'].map((called) =>
    flow(`${called}_each`, [each('items', { flowName: called, itemObject: undefined, input: called === 'mir_ask' ? { who: cel('item.who') } : { note: cel('item.note') } })])),
  // What a schedule starts: the flow finds the list itself.
  flow('mir_nightly', [
    { id: 'find', type: 'get_record', label: 'Find', config: { objectName: BATCH, filter: { id: cel('vars.batch') }, outputVariable: 'found' } },
    each('found.lines'),
  ], { type: 'autolaunched', runAs: 'system', variables: [{ name: 'batch', type: 'text', isInput: true }] }),
  flow('mir_settle_each', [each('items', { flowName: 'mir_settle', input: {} })], { runAs: 'system' }),
  flow('mir_wait', [
    { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'signal', signalName: 'go' } }, each('items'),
  ]),
  flow('mir_told', [
    { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'signal', signalName: 'go' } }, each('vars.hold.items'),
  ], { variables: [] }),
  // Both people decide, and what each sends is kept for the step after.
  flow('mir_decide', [
    approval('lead', [{ type: 'user', value: ANN }, { type: 'user', value: BEN }], {
      behavior: 'unanimous', decisionOutputs: [{ key: 'items', multiple: true }, { key: 'record' }],
    }),
    { id: 'mark', type: 'update_record', label: 'Mark', config: { objectName: BATCH, filter: { id: cel('record.id') }, fields: { name: 'decided' } } },
    each('vars.lead.items'),
  ], { variables: [], runAs: 'system' }),
  // Each item is signed by one person, who may add a note; the item's id is handed on beside it.
  flow('mir_sign', [approval('ask', [{ type: 'expression', value: 'vars.who' }], { decisionOutputs: [{ key: 'note' }] })], {
    type: 'autolaunched',
    variables: [{ name: 'who', type: 'text', isInput: true }, { name: 'claim', type: 'text', isInput: true, objectName: CLAIM }],
  }),
  flow('mir_sign_each', [
    each('items', { flowName: 'mir_sign', input: { who: cel('item.who'), claim: cel('item.id') } }),
    { id: 'mark', type: 'update_record', label: 'Mark', config: { objectName: CLAIM, filter: { id: cel('items[0].id') }, fields: { name: 'signed' } } },
  ]),
  { ...flow('mir_saved', [each('record.lines')], { type: 'record_change', variables: [] }), nodes: [
    { ...START, config: { objectName: BATCH, triggerType: 'record-after-create', condition: cel('record.name == "lines"') } }, each('record.lines'), END,
  ] },
];

const everyone = PermissionSetSchema.parse({
  name: 'mir_everyone', label: 'Everyone',
  objects: Object.fromEntries([CLAIM, BATCH].map((name) => [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false }])),
});

let stack: VerifyStack;
let ql: any;
const token: Record<string, string> = {};
const userId: Record<string, string> = {};

const create = async (by: string, name: string, data: Record<string, unknown> = {}) => {
  const body: any = await (await stack.apiAs(token[by]!, 'POST', `/data/${name}`, { name: 'row', ...data })).json();
  return String(body.id ?? body.record?.id);
};
const claim = (by: string, amount = 500) => create(by, CLAIM, { amount });
const requestsOn = (id: string): Promise<any[]> => ql.find('sys_approval_request', { where: { record_id: id }, ...SYSTEM });
const start = (by: string, name: string, params: unknown) => stack.apiAs(token[by]!, 'POST', `/automation/${name}/trigger`, { params });
const item = (id: string, also: Record<string, unknown> = {}) => ({ id, who: userId.ann, ...also });
const runOf = async (res: Response) => { const body: any = await res.json(); return String(body.data?.runId ?? body.runId); };

beforeAll(async () => {
  stack = await bootStack(defineStack({
    manifest: { id: 'com.dogfood.mir', namespace: 'mir', version: '0.0.0', type: 'app', name: 'Claims' },
    requires: ['automation', 'triggers'],
    objects: [
      object(CLAIM, { amount: Field.number({ label: 'Amount' }), pin: Field.password({ label: 'Pin' }) }),
      object(BATCH, { lines: Field.json({ label: 'Lines' }) }),
    ],
    flows: FLOWS,
    actions: [{ name: 'mir_decide_action', label: 'Decide', objectName: BATCH, type: 'flow', target: 'mir_decide', locations: ['record_page'] },
      ...['mir_notes', 'mir_note_as_system_each', 'mir_hands_id', 'mir_ask_each'].map((target) =>
        ({ name: `${target}_action`, label: target, objectName: BATCH, type: 'flow', target, locations: ['record_page'] }))],
  } as never) as never, {
    automation: true,
    security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, everyone], fallbackPermissionSet: everyone.name }),
    extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
  });
  ql = await stack.kernel.getServiceAsync('objectql');
  for (const [name, email] of [['ann', ANN], ['ben', BEN]] as const) {
    token[name] = await stack.signUp(email);
    userId[name] = String((await ql.findOne('sys_user', { where: { email }, ...SYSTEM })).id);
  }
}, 180_000);
afterAll(async () => { await stack?.stop(); });

describe('the items of a map step that name records', () => {
  it('open an approval on a row the starter may read, and on no other', async () => {
    const own = await claim('ann');
    const other = await claim('ben');

    expect((await start('ann', 'mir_start', { items: [item(own)] })).status).toBe(200);
    expect(await requestsOn(own)).toHaveLength(1);

    const both = await claim('ann');
    const refused = await start('ann', 'mir_start', { items: [item(both), item(other)] });
    const text = await refused.text();
    expect(refused.status, text).toBe(400);
    expect(text).not.toContain(other);
    expect([await requestsOn(both), await requestsOn(other)], 'no item starts').toEqual([[], []]);
    expect((await stack.apiAs(token.ann!, 'GET', `/data/${CLAIM}/${other}`)).status, 'the row stays closed').toBe(404);
  });

  it('are judged and shown by the stored values, not the sent ones', async () => {
    const large = await claim('ann', 5000);
    expect((await start('ann', 'mir_start', { items: [item(large, { amount: 1 })] })).status).toBe(200);
    const [request] = await requestsOn(large);
    expect(JSON.parse(String(request.payload_json)).amount).toBe(5000);

    const small = await claim('ann', 10);
    expect((await start('ann', 'mir_start', { items: [item(small, { amount: 9999 })] })).status).toBe(200);
    expect(await requestsOn(small)).toEqual([]);
  });

  it('are data where only the request or the item names their object', async () => {
    const own = await claim('ann');
    for (const body of [
      { params: { items: [item(own)] } },
      { objectName: CLAIM, params: { items: [item(own)] } },
      { params: { items: [item(own, { object_name: CLAIM })] } },
    ]) {
      expect((await stack.apiAs(token.ann!, 'POST', '/automation/mir_undeclared/trigger', body)).status).toBe(400);
    }
    expect(await requestsOn(own)).toEqual([]);
  });

  describe('are data where the step names no object and they are rows of another one', () => {
    const act = async (target: string) => {
      const [batch, other] = [await create('ann', BATCH), await claim('ben')];
      const items = [item(other, { note: `n-${other}` }), item('ext-1', { note: `x-${other}` })];
      const res = await stack.apiAs(token.ann!, 'POST', `/actions/${BATCH}/${target}_action/${batch}`, { params: { items } });
      const notes: any[] = await ql.find(BATCH, { where: { name: { $in: items.map((i: any) => i.note) } }, ...SYSTEM });
      return { status: res.status, text: await res.text(), notes: notes.length, requests: [...await requestsOn(batch), ...await requestsOn(other)] };
    };

    it('and run a flow that reads its input', async () => {
      const done = await act('mir_notes');
      expect(done, done.text).toMatchObject({ status: 200, notes: 2 });
    });

    it('and run one that runs as the system, whose input holds no id', async () => {
      const done = await act('mir_note_as_system_each');
      expect(done, done.text).toMatchObject({ status: 200, notes: 2 });
    });

    it('and stop the step where it hands on their id and that flow runs as the system', async () => {
      const done = await act('mir_hands_id');
      expect(done).toMatchObject({ status: 400, notes: 0 });
      expect(done.text).toContain('itemObject');
    });

    it('and give an approval nothing to open on, the record of the run included', async () => {
      const done = await act('mir_ask_each');
      expect(done).toMatchObject({ status: 400, requests: [] });
      expect(done.text).toContain('no target object');
    });
  });

  it('are judged and shown by the stored values in a run a schedule starts', async () => {
    const [large, small] = [await create('ben', CLAIM, { amount: 5000, pin: 'pin-4711' }), await claim('ben', 10)];
    const batch = await create('ann', BATCH, { lines: [item(small, { amount: 9999 }), item(large, { amount: 1 })] });
    const automation: any = await stack.kernel.getServiceAsync('automation');
    const run = await automation.execute('mir_nightly', { startedBySystem: true, params: { batch } });
    expect(run.status, run.error).toBe('paused');
    expect(await requestsOn(small)).toEqual([]);
    const [request] = await requestsOn(large);
    expect(JSON.parse(String(request.payload_json)).amount).toBe(5000);
    expect((await ql.findOne(CLAIM, { where: { id: large }, ...SYSTEM })).pin, 'a value is stored').toBeTruthy();
    expect(JSON.stringify([request, await automation.getRun(run.runId)]), 'no credential in it').not.toContain('pin-4711');
  });

  it('are read as the starter in flows that run as the system', async () => {
    const [own, other] = [await claim('ann'), await claim('ben')];
    expect((await start('ann', 'mir_settle_each', { items: [item(own)] })).status).toBe(200);
    expect((await start('ann', 'mir_settle_each', { items: [item(other)] })).status).toBe(400);
    const names = await Promise.all([own, other].map(async (id) => (await ql.findOne(CLAIM, { where: { id }, ...SYSTEM })).name));
    expect(names).toEqual(['settled', 'row']);
  });

  it('are read as the person whose write started the run', async () => {
    const [own, other] = [await claim('ann'), await claim('ben')];
    for (const id of [own, other]) await create('ann', BATCH, { name: 'lines', lines: [item(id)] });
    expect(await requestsOn(own)).toHaveLength(1);
    expect(await requestsOn(other)).toEqual([]);
  });

  it('are read for nobody whose account is closed since', async () => {
    for (const closed of [false, true]) {
      const id = await claim('ann');
      const run = await runOf(await start('ann', 'mir_wait', { items: [item(id)] }));
      if (closed) await ql.update('sys_user', { id: userId.ann, banned: true }, SYSTEM);
      try {
        const automation: any = await stack.kernel.getServiceAsync('automation');
        await automation.resume(run, {});
      } finally {
        if (closed) await ql.update('sys_user', { id: userId.ann, banned: false }, SYSTEM);
      }
      expect(await requestsOn(id)).toHaveLength(closed ? 0 : 1);
    }
  });

  it('sent with a resume are read for the caller of its door, and for nobody where none is named', async () => {
    const automation: any = await stack.kernel.getServiceAsync('automation');
    const byDoor = (run: string, signal: unknown) => stack.apiAs(token.ann!, 'POST', `/automation/mir_told/runs/${run}/resume`, signal);
    for (const [mine, resume, opened] of [[true, byDoor, 1], [false, byDoor, 0], [true, (run: string, signal: unknown) => automation.resume(run, signal), 0]] as const) {
      const id = await claim(mine ? 'ann' : 'ben');
      await resume(await runOf(await start('ann', 'mir_told', {})), { output: { items: [item(id)] } });
      expect(await requestsOn(id)).toHaveLength(opened);
    }
  });

  it('go on after an approver who writes a note and may not read the next one', async () => {
    const [first, second] = [await claim('ann'), await claim('ann')];
    const read = async (id: string) => (await stack.apiAs(token.ben!, 'GET', `/data/${CLAIM}/${id}`)).status;
    expect((await start('ann', 'mir_sign_each', { items: [item(first, { who: userId.ben }), item(second)] })).status).toBe(200);
    const decide = async (by: string, id: string) => {
      const [request] = await requestsOn(id);
      const res = await stack.apiAs(token[by]!, 'POST', `/approvals/requests/${request.id}/approve`, { outputs: { note: 'ok' } });
      const text = await res.text();
      expect(res.status, text).toBe(200);
      expect(text).not.toContain('resumeError');
    };
    await decide('ben', first);
    expect((await requestsOn(second)).map(({ status }) => status)).toEqual(['pending']);
    expect(await read(second), 'the next one stays closed to them').toBe(404);
    await decide('ann', second);
    expect((await ql.findOne(CLAIM, { where: { id: first }, ...SYSTEM })).name).toBe('signed');
  });

  it.each([
    ['by the last voter', ['ann', 'ben'], 'ben'],
    ['by a voter before the last', ['ben', 'ann'], 'ben'],
  ])('sent with a decision %s are read for whoever sent them, and move no run to another record', async (_when, voters, sender) => {
    for (const passes of [true, false]) {
      const id = await claim('ann');
      if (passes) await shareWith(id, sender);
      const batch = await create('ann', BATCH);
      const decoy = await create('ann', BATCH);
      expect((await stack.apiAs(token.ann!, 'POST', `/actions/${BATCH}/mir_decide_action/${batch}`, {})).status).toBe(200);
      const [request] = await requestsOn(batch);
      for (const voter of voters) {
        await stack.apiAs(token[voter]!, 'POST', `/approvals/requests/${request.id}/approve`,
          voter === sender ? { outputs: { items: [item(id)], record: { id: decoy } } } : {});
      }
      const names = await Promise.all([batch, decoy].map(async (row) => (await ql.findOne(BATCH, { where: { id: row }, ...SYSTEM })).name));
      expect(names).toEqual(['decided', 'row']);
      expect(await requestsOn(id)).toHaveLength(passes ? 1 : 0);
    }
  });
});

/** Give `who` read access to one claim. */
async function shareWith(id: string, who: string): Promise<void> {
  const shares: any = await stack.kernel.getServiceAsync('sharing');
  await shares.grant({ object: CLAIM, recordId: id, recipientType: 'user', recipientId: userId[who], accessLevel: 'read' }, { isSystem: true });
}
