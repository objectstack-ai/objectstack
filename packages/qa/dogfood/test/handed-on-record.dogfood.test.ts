// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow works on a row a person sent only if that person may read it: the rule
 * where a flow hands a row's id to a flow it calls, and where a flow's write
 * fires another flow, on a booted stack and through its real doors.
 *
 * Each case runs with a row the person may read (the control) and with one they
 * may not. The rows are told apart by their owner: the object is private.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { suppliedBy } from '@objectstack/core';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

const CLAIM = 'hor_claim';
/** A list of claims; `hor_list` fires the flow that settles each. The other two hand their lines on to one. */
const LIST = 'hor_list';
const DRAFT = 'hor_draft';
const INBOX = 'hor_inbox';
const SYSTEM = { context: { isSystem: true } } as const;
const ANN = 'hor-ann@verify.test';
const BEN = 'hor-ben@verify.test';
const cel = (source: string) => ({ dialect: 'cel', source });
const START = { id: 'start', type: 'start', label: 'Start' };
const END = { id: 'end', type: 'end', label: 'End' };

const flow = (name: string, inputs: string[], nodes: any[], extra: Record<string, unknown> = {}, start: Record<string, unknown> = {}) => {
  const all = [{ ...START, ...start }, ...nodes, END];
  return {
    name, label: name, type: 'screen', status: 'active',
    variables: inputs.map((input) => ({ name: input, type: 'json', isInput: true })),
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
const CALLED = { type: 'autolaunched', runAs: 'system' };
const settle = (id: string) => ({ id: 'write', type: 'update_record', label: 'Write', config: { objectName: CLAIM, filter: { id: cel(id) }, fields: { name: 'settled' } } });
const each = (collection: string, input: Record<string, unknown>, config: Record<string, unknown> = {}) =>
  ({ id: 'each', type: 'map', label: 'Each', config: { collection: cel(collection), flowName: 'hor_settle', input, ...config } });
const call = (input: Record<string, unknown>, flowName = 'hor_settle') => ({ id: 'call', type: 'subflow', label: 'Call', config: { flowName, input } });
const file = (objectName: string, lines: string, name = 'lines') =>
  ({ id: 'file', type: 'create_record', label: 'File', config: { objectName, fields: { name, lines: cel(lines) } } });
const onCreate = (objectName: string, name = 'lines') =>
  ({ config: { objectName, triggerType: 'record-after-create', condition: cel(`record.name == "${name}"`) } });
const approval = { id: 'lead', type: 'approval', label: 'Lead', config: { approvers: [{ type: 'user', value: BEN }], behavior: 'first_response', lockRecord: false } };
const wait = { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'signal', signalName: 'go' } };

/** Ways to write an item's own id. */
const OWN_IDS = [
  ['by the item\'s name', 'hor_own_name', 'item.id'],
  ['by the item\'s key', 'hor_own_key', 'vars["item"].id'],
  ['by a computed place in the list', 'hor_own_place', 'items[i + 0].id'],
  ['from a computed list', 'hor_own_list', 'items.map(q, q.id)[0]'],
  ['trimmed', 'hor_own_trimmed', 'item.id.trim()'],
  ['in two parts', 'hor_own_parts', 'item.id.substring(0, 4) + item.id.substring(4)'],
] as const;

/** Ways to make a value of an item's own id before the step, or of its length, and an id to send. */
const MADE_OF: ReadonlyArray<[how: string, name: string, sets: Record<string, string>, source: string, id: unknown]> = [
  ['a number, in a variable', 'hor_made_number', { nums: 'items.map(q, int(q.id))' }, 'nums[i]', '07'],
  ['trimmed, in a variable', 'hor_made_trimmed', { trimmed: 'items.map(q, q.id.trim())' }, 'trimmed[i]', ' 7 '],
  ['its length', 'hor_made_length', { count: 'items.size()' }, 'size(item.id)', 'aaaaaaa'],
  ['one in a variable, computed again', 'hor_made_again', { kept: 'items.map(q, q.id)' }, '"t" + string(kept[i])', 7],
];

const loop = (body: any[], config: Record<string, unknown> = {}) =>
  ({ id: 'loop', type: 'loop', label: 'Loop', config: { collection: cel('doc'), body: { nodes: body, edges: [] }, ...config } });
const set = (id: string, assignments: Record<string, string>) =>
  ({ id, type: 'assignment', label: id, config: { assignments: Object.fromEntries(Object.entries(assignments).map(([to, from]) => [to, cel(from)])) } });
const caught = (id: string, config: Record<string, unknown> = {}) => ({
  id: 'both', type: 'try_catch', label: 'Both',
  config: { try: { nodes: [set('fails', { n: 'int("x")' })], edges: [] }, catch: { nodes: [settle(id)], edges: [] }, ...config },
});
/** Ways a called flow comes to the id in the list `doc`. */
const IN_CALLED: ReadonlyArray<[how: string, name: string, nodes: any[]]> = [
  ['a member of the item of a loop that names none', 'hor_item', [loop([settle('item.ref')])]],
  ['the item itself, of a loop that names none', 'hor_item_id', [set('keep', { ids: 'doc[0].refs' }), loop([settle('item')], { collection: cel('ids') })]],
  ['the item an error in a loop names', 'hor_error_item', [loop([caught('vars["$error"].item.ref')])]],
  ['the same, by a name of the flow\'s own', 'hor_error_named', [loop([caught('err.item.ref', { errorVariable: 'err' })], { iteratorVariable: 'line' })]],
  ['the list of a loop with no steps in it', 'hor_loop_items', [{ id: 'loop', type: 'loop', label: 'Loop', config: { collection: 'doc' } }, settle('vars["$loopItems"][0].ref')]],
  ['a variable whose name goes on from another\'s', 'hor_goes_on', [set('keep', { 'kept.row': 'doc[0].ref' }), set('copy', { copy: 'kept' }), settle('copy.row')]],
];
const APPROVED = ['hor_approved', 'hor_approved_below'];

const FLOWS = [
  flow('hor_settle', ['doc'], [settle('doc')], CALLED),
  flow('hor_settle_row', ['row'], [settle('row.ref')], CALLED),
  flow('hor_member', ['items'], [each('items', { doc: cel('item.ref') })]),
  flow('hor_whole', ['items'], [each('items', { row: cel('item') }, { flowName: 'hor_settle_row' })]),
  flow('hor_computed', ['items'], [each('items.map(i, i.ref)', { doc: cel('item') })]),
  flow('hor_called', ['items'], [call({ doc: cel('items[0].ref') })]),
  flow('hor_loop', ['items'], [{
    id: 'loop', type: 'loop', label: 'Loop',
    config: { collection: cel('items'), iteratorVariable: 'line', body: { nodes: [call({ doc: cel('line.ref') })], edges: [] } },
  }]),

  // A flow of the person's own comes between, and the last one computes which row it writes.
  flow('hor_settle_computed', ['doc'], [settle('doc + ""')], CALLED),
  flow('hor_between', ['doc'], [call({ doc: cel('doc') }, 'hor_settle_computed')],
    { type: 'autolaunched', variables: [{ name: 'doc', type: 'text', isInput: true, objectName: CLAIM }] }),
  flow('hor_between_reads', ['doc'], [
    { id: 'look', type: 'get_record', label: 'Look', config: { objectName: CLAIM, filter: { id: cel('doc') }, outputVariable: 'seen' } },
    call({ doc: cel('doc') }, 'hor_settle_computed'),
  ], { type: 'autolaunched' }),
  flow('hor_through', ['items'], [call({ doc: cel('items[0].ref') }, 'hor_between')]),
  flow('hor_through_reads', ['items'], [call({ doc: cel('items[0].ref') }, 'hor_between_reads')]),
  flow('hor_through_map', ['items'], [each('items', { doc: cel('item.ref') }, { flowName: 'hor_between_reads' })]),

  // The called flow sets what it was handed to a variable, and works by that.
  ...[['hor_settle_kept', 'doc', 'doc'], ['hor_settle_kept_member', 'row', 'row.ref']].map(([name, input, source]) => flow(name!, [input!], [
    { id: 'keep', type: 'assignment', label: 'Keep', config: { assignments: { kept: cel(source!) } } }, settle('kept'),
  ], CALLED)),
  flow('hor_kept', ['items'], [each('items', { doc: cel('item.ref') }, { flowName: 'hor_settle_kept' })]),
  flow('hor_kept_member', ['items'], [call({ row: cel('items[0]') }, 'hor_settle_kept_member')]),
  flow('hor_among', ['items'], [call({ doc: cel('items[0].ref') }, 'hor_settle_among')]),
  flow('hor_settle_among', ['doc'], [{
    id: 'write', type: 'update_record', label: 'Write',
    config: { objectName: CLAIM, filter: { $and: [{ id: { $in: [cel('doc')] } }] }, multi: true, fields: { name: 'settled' } },
  }], CALLED),

  // The called flow leaves a name to the engine, or reads by one that goes on from another.
  ...IN_CALLED.map(([, name, nodes]) => flow(`${name}_called`, ['doc'], nodes, CALLED)),
  ...IN_CALLED.map(([, name]) => flow(name, ['items'], [call({ doc: cel('items') }, `${name}_called`)])),
  ...IN_CALLED.map(([, name]) => flow(`${name}_map`, ['items'], [each('[items]', { doc: cel('item') }, { flowName: `${name}_called` })])),

  // The called flow runs as the user, and goes on as whoever approves in it.
  flow('hor_approved', ['doc'], [approval, settle('doc')], { type: 'autolaunched' }),
  flow('hor_approved_below', ['doc'], [call({ doc: cel('doc') }, 'hor_approved')], { type: 'autolaunched' }),
  ...APPROVED.map((called) => flow(`${called}_first`, ['items'], [call({ doc: cel('items[0].ref') }, called)])),

  // An item's own id, for a called flow whose definition does not show the object.
  ...OWN_IDS.map(([, name, source]) => flow(name, ['items'], [each('items', { doc: cel(source) }, { flowName: 'hor_settle_computed', indexVariable: 'i' })])),

  // A value made of an item's own id before the step, or of its length.
  ...MADE_OF.map(([, name, sets, source]) => flow(name, ['items'], [
    { id: 'keep', type: 'assignment', label: 'Keep', config: { assignments: Object.fromEntries(Object.entries(sets).map(([to, from]) => [to, cel(from)])) } },
    each('items', { doc: cel(source) }, { flowName: 'hor_settle_computed', indexVariable: 'i' }),
  ])),

  // A run that files a list, whose write fires the flow that settles it.
  flow('hor_fired', [], [each('record.lines', {}, { flowName: 'hor_settle_record', itemObject: CLAIM })], { type: 'record_change' }, onCreate(LIST)),
  flow('hor_settle_record', [], [settle('record.id')], CALLED),
  ...[LIST, DRAFT, INBOX].map((target) => flow(`hor_decided_${target}`, ['items'], [
    approval, file(target, 'items'),
  ], { runAs: 'system' })),
  // Fired in between, and itself writes the list that fires the last one.
  flow('hor_inbox_filed', [], [file(LIST, 'record.lines')], { type: 'record_change', runAs: 'system' }, onCreate(INBOX)),
  // A run that names no user starts no flow that runs as the system, so its list is asked about.
  flow('hor_nightly', [], [wait, file(LIST, 'vars.hold.items', 'asks')], { runAs: 'system' }),
  flow('hor_fired_asks', [], [each('record.lines', {}, { flowName: 'hor_ask', itemObject: CLAIM })], { type: 'record_change' }, onCreate(LIST, 'asks')),
  flow('hor_ask', [], [approval], { type: 'autolaunched' }),
];

const everyone = PermissionSetSchema.parse({
  name: 'hor_everyone', label: 'Everyone',
  objects: Object.fromEntries([CLAIM, LIST, DRAFT, INBOX].map((name) => [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false }])),
});
const object = (name: string) => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel: name === CLAIM ? 'private' : 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), ...(name === CLAIM ? {} : { lines: Field.json({ label: 'Lines' }) }) },
} as never);

let stack: VerifyStack;
let ql: any;
let automation: any;
let annId: string;
const token: Record<string, string> = {};

const create = async (by: string, name: string, data: Record<string, unknown> = {}) => {
  const body: any = await (await stack.apiAs(token[by]!, 'POST', `/data/${name}`, { name: 'row', ...data })).json();
  return String(body.id ?? body.record?.id);
};
const settled = async (id: string) => (await ql.findOne(CLAIM, { where: { id }, ...SYSTEM })).name === 'settled';
/** The claim is settled, once what the write fired has had its time. */
const settledInTime = (id: string) => vi.waitFor(async () => expect(await settled(id)).toBe(true));
const requestsOn = (id: string): Promise<any[]> => ql.find('sys_approval_request', { where: { record_id: id }, ...SYSTEM });

beforeAll(async () => {
  stack = await bootStack(defineStack({
    manifest: { id: 'com.dogfood.hor', namespace: 'hor', version: '0.0.0', type: 'app', name: 'Claims' },
    requires: ['automation', 'triggers'],
    objects: [CLAIM, LIST, DRAFT, INBOX].map(object),
    flows: FLOWS,
    hooks: [{
      name: 'hor_draft_filed', label: 'File a draft', object: DRAFT, events: ['afterInsert'],
      body: {
        language: 'js', capabilities: ['api.read', 'api.write'],
        source: `if (ctx.input.name === 'lines') await ctx.api.object('${LIST}').insert({ name: 'lines', lines: ctx.input.lines });`,
      },
    }],
    actions: [...[LIST, DRAFT, INBOX].map((target) => `hor_decided_${target}`), ...APPROVED.map((called) => `${called}_first`)].map((name) => ({
      name, label: name, objectName: LIST, type: 'flow', target: name, locations: ['record_page'],
      params: [{ name: 'items', label: 'Items', type: 'json' }],
    })),
  } as never) as never, {
    automation: true,
    security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, everyone], fallbackPermissionSet: everyone.name }),
    extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
  });
  ql = await stack.kernel.getServiceAsync('objectql');
  automation = await stack.kernel.getServiceAsync('automation');
  for (const [name, email] of [['ann', ANN], ['ben', BEN]] as const) token[name] = await stack.signUp(email);
  annId = String((await ql.findOne('sys_user', { where: { email: ANN }, ...SYSTEM })).id);
}, 180_000);
afterAll(async () => { await stack?.stop(); });

describe('a row whose id a flow hands to a flow it calls', () => {
  it.each([
    ['a member of an item', 'hor_member'],
    ['an item handed on whole', 'hor_whole'],
    ['an item of a computed list', 'hor_computed'],
    ['a member, from a subflow step', 'hor_called'],
    ['a member of a loop\'s item, from a subflow step', 'hor_loop'],
    ['through a flow of their own that names the object', 'hor_through'],
    ['through a flow of their own that looks it up', 'hor_through_reads'],
    ['through a flow of their own, from a map step', 'hor_through_map'],
    ['kept in a variable first', 'hor_kept'],
    ['a member, kept in a variable first', 'hor_kept_member'],
    ['one of a list written out, inside an `$and`', 'hor_among'],
    ...IN_CALLED.flatMap(([how, name]) => [[how, name], [`${how}, from a map step`, `${name}_map`]] as Array<[string, string]>),
  ])('is worked on where the person who sent it may read it, and only there: %s', async (_where, name) => {
    const [own, other] = [await create('ann', CLAIM), await create('ben', CLAIM)];
    const start = (ref: string) => stack.apiAs(token.ann!, 'POST', `/automation/${name}/trigger`, { params: { items: [{ ref, refs: [ref] }] } });

    const done = await start(own);
    expect(done.status, await done.text()).toBe(200);
    const refused = await start(other);
    const text = await refused.text();
    expect(refused.status, text).toBe(400);
    expect(text).not.toContain(other);
    expect([await settled(own), await settled(other)]).toEqual([true, false]);
  });

  it.each(OWN_IDS)('is worked on for no one, where it is an item\'s own id and nothing says of which object: %s', async (_how, name) => {
    const ids = [await create('ann', CLAIM), await create('ben', CLAIM)];
    for (const id of ids) for (const own of [id, ` ${id} `]) {
      const refused = await stack.apiAs(token.ann!, 'POST', `/automation/${name}/trigger`, { params: { items: [{ id: own }] } });
      const text = await refused.text();
      expect(refused.status, text).toBe(400);
      expect(text).toContain('itemObject');
      expect(await settled(id)).toBe(false);
    }
  });

  it.each(MADE_OF)('is worked on for no one, where the id is made of an item\'s own: %s', async (_how, name, _sets, _source, id) => {
    for (const row of ['7', 't7']) {
      if (!(await ql.findOne(CLAIM, { where: { id: row }, ...SYSTEM }))) await ql.insert(CLAIM, { id: row, name: 'row' }, SYSTEM);
    }
    const refused = await stack.apiAs(token.ann!, 'POST', `/automation/${name}/trigger`, { params: { items: [{ id }] } });
    const text = await refused.text();
    expect(refused.status, text).toBe(400);
    expect(text).toContain('itemObject');
    expect([await settled('7'), await settled('t7')]).toEqual([false, false]);
  });

  it.each([[7.5], [true], [2 ** 53], [[7.5]]])('is worked on for no one, where an item holds %j for its id', async (none) => {
    const refused = await stack.apiAs(token.ann!, 'POST', '/automation/hor_own_name/trigger', { params: { items: [{ id: none }] } });
    const text = await refused.text();
    expect(refused.status, text).toBe(400);
    expect(text).toContain('neither text nor a whole number');
  });
});

describe('a row whose id a flow hands to one that goes on as whoever approves in it', () => {
  it.each(APPROVED)('is read for who sent it before it starts: %s', async (called) => {
    const [own, other] = [await create('ann', CLAIM), await create('ben', CLAIM)];
    const start = async (ref: string) => {
      const list = await create('ann', LIST);
      return { list, answer: await stack.apiAs(token.ann!, 'POST', `/actions/${LIST}/${called}_first/${list}`, { params: { items: [{ ref }] } }) };
    };
    const refused = await start(other);
    expect(refused.answer.status, await refused.answer.text()).toBe(400);
    expect(await requestsOn(refused.list)).toEqual([]);
    const done = await start(own);
    expect(done.answer.status, await done.answer.text()).toBe(200);
    expect(await requestsOn(done.list)).toHaveLength(1);
    expect(await settled(other)).toBe(false);
  });
});

describe('a row in a list a run files, whose write fires another flow', () => {
  const decide = async (target: string, id: string) => {
    const list = await create('ann', LIST);
    const started = await stack.apiAs(token.ann!, 'POST', `/actions/${LIST}/hor_decided_${target}/${list}`, { params: { items: [{ id }] } });
    expect(started.status, await started.text()).toBe(200);
    const [request] = await requestsOn(list);
    expect((await stack.apiAs(token.ben!, 'POST', `/approvals/requests/${request.id}/approve`, {})).status).toBe(200);
  };

  it.each([
    ['by the write itself', LIST],
    ['with a hook in between', DRAFT],
    ['with a flow in between', INBOX],
  ])('is read for who supplied it, and not for who approved: %s', async (_how, target) => {
    const [starters, deciders] = [await create('ann', CLAIM), await create('ben', CLAIM)];
    await decide(target, deciders);
    await decide(target, starters);
    await settledInTime(starters);
    expect(await settled(deciders)).toBe(false);
  });

  it('is read for who answered a run nobody started', async () => {
    const [own, other] = [await create('ann', CLAIM), await create('ben', CLAIM)];
    for (const id of [other, own]) {
      const { runId } = await automation.execute('hor_nightly', { startedBySystem: true });
      // As a door that takes an answer says whose it is.
      await automation.resume(runId, suppliedBy({ output: { items: [{ id }] } }, [{ kind: 'person', userId: annId }]));
    }
    await vi.waitFor(async () => expect(await requestsOn(own)).toHaveLength(1));
    expect(await requestsOn(other)).toEqual([]);
  });

  it('is read for who saved the list by hand', async () => {
    const [own, other] = [await create('ann', CLAIM), await create('ben', CLAIM)];
    for (const id of [other, own]) await create('ann', LIST, { name: 'lines', lines: [{ id }] });
    await settledInTime(own);
    expect(await settled(other)).toBe(false);
  });
});
