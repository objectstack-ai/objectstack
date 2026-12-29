// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46525] One flow run in one HTTP request saves a line under an account,
// hands the account to a colleague and saves a second line. The row that says
// whether the person may edit the account is read once in a request
// (`plugin-sharing/src/held-request-reads.ts`), so the second line must be
// judged by the owner the flow's own step has just given.
//
// Real stack over the HTTP door, real security and sharing services. The
// person reads every account (`viewAllRecords`), so nothing but the verdict on
// editing it can refuse a line. Hooks, other requests and transactions:
// `plugin-security/src/held-write-verdict-rows-46525.test.ts`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const ACCOUNT = 'hwv_account';
const LINE = 'hwv_line';
const SYS = { context: { isSystem: true } } as const;

const account = ObjectSchema.create({ name: ACCOUNT, label: 'Account', pluralLabel: 'Accounts', sharingModel: 'private', fields: { name: Field.text({ label: 'Name', required: true }) } });
const line = ObjectSchema.create({
  name: LINE, label: 'Line', pluralLabel: 'Lines', sharingModel: 'controlled_by_parent',
  fields: { name: Field.text({ label: 'Name', required: true }), account: Field.masterDetail(ACCOUNT, { label: 'Account', required: true }) },
} as never);

const cel = (source: string) => ({ dialect: 'cel', source });
const saveLine = (id: string) => ({ id, type: 'create_record', label: id, config: { objectName: LINE, fields: { name: id, account: cel('account_id') } } });
const variable = (name: string) => ({ name, type: 'text', isInput: true, isOutput: false });
/** A flow run as the person: a line, then `between`, then two lines more. */
const flow = (name: string, between: Array<Record<string, unknown>>) => {
  const steps = [saveLine('first'), ...between, saveLine('second'), saveLine('third')];
  const path = ['start', ...steps.map((step) => String(step.id)), 'end'];
  return {
    name, label: name, type: 'autolaunched', status: 'active', runAs: 'user',
    variables: [variable('account_id'), variable('colleague_id')],
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...steps, { id: 'end', type: 'end', label: 'End' }],
    edges: path.slice(1).map((target, i) => ({ id: `e${i}`, source: path[i], target })),
  };
};
const handOver = { id: 'hand_over', type: 'update_record', label: 'Hand over', config: { objectName: ACCOUNT, filter: { id: cel('account_id') }, fields: { owner_id: cel('colleague_id') } } };

const app = defineStack({
  manifest: { id: 'com.dogfood.held-write-verdict-rows', namespace: 'hwv', version: '0.0.0', type: 'app', name: 'Held Write Verdict Rows Fixture', description: 'A flow hands an account over between two of its lines.' },
  requires: ['automation'],
  objects: [account, line],
  flows: [flow('hwv_three_lines', []), flow('hwv_hands_over', [handOver])],
} as never);

const member: PermissionSet = PermissionSetSchema.parse({
  name: 'hwv_member', label: 'Held Write Verdict Rows Member',
  objects: {
    [ACCOUNT]: { allowRead: true, allowCreate: true, allowEdit: true, allowTransfer: true, viewAllRecords: true },
    [LINE]: { allowRead: true, allowCreate: true, allowEdit: true },
  },
});

describe('[#46525] the lines a flow saves under an account it hands over', () => {
  let stack: VerifyStack;
  let ql: any;
  let token: string;
  let personId: string;
  let colleagueId: string;
  /** Verdict reads of the account that reached the engine. */
  let verdictReads = 0;

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, member], fallbackPermissionSet: member.name }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    token = await stack.signUp('hwv-person@verify.test');
    await stack.signUp('hwv-colleague@verify.test');
    const idOf = async (email: string) => String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
    [personId, colleagueId] = [await idOf('hwv-person@verify.test'), await idOf('hwv-colleague@verify.test')];
    for (const user_id of [personId, colleagueId]) await ql.insert('sys_user_permission_set', { user_id, permission_set: member.name }, SYS);
    const find = ql.find.bind(ql);
    ql.find = (object: string, query: any) => {
      if (object === ACCOUNT && query?.context?.isSystem && query.fields?.includes('owner_id')) verdictReads += 1;
      return find(object, query);
    };
  }, 300_000);
  afterAll(async () => { await stack?.stop?.(); });

  const openAccount = async (name: string): Promise<string> => {
    const res = await stack.apiAs(token, 'POST', `/data/${ACCOUNT}`, { name });
    expect(res.status, await res.clone().text()).toBe(201);
    return String(((await res.json()) as any).id);
  };
  const run = async (name: string, id: string): Promise<string> => {
    verdictReads = 0;
    return (await stack.apiAs(token, 'POST', `/automation/${name}/trigger`, { params: { account_id: id, colleague_id: colleagueId } })).text();
  };
  const linesOf = async (id: string) => ((await ql.find(LINE, { where: { account: id }, limit: 10, ...SYS })) as any[]).map((row) => row.name).sort();
  const ownerOf = async (id: string) => (await ql.findOne(ACCOUNT, { where: { id }, ...SYS })).owner_id;

  it('CONTROL: an account that stays is judged from one read for all three lines', async () => {
    await run('hwv_three_lines', await openAccount('warms the watch'));
    const id = await openAccount('stays');
    const answer = await run('hwv_three_lines', id);
    expect(await linesOf(id), answer).toEqual(['first', 'second', 'third']);
    expect(verdictReads).toBeGreaterThan(0);
    expect(verdictReads).toBeLessThan(3);
  });

  it('after the step that hands it over, the next line is refused and the run ends', async () => {
    const id = await openAccount('goes');
    const answer = await run('hwv_hands_over', id);
    expect(await ownerOf(id), answer).toBe(colleagueId);
    expect(await linesOf(id), answer).toEqual(['first']);
    expect(answer).toMatch(/permission|PERMISSION_DENIED|FORBIDDEN/i);
  });
});
