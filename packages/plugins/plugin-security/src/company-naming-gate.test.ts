// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46272, ADR-0117 D2 and D4] Which company a person may name on a write, driven
 * through the registered authorization middleware and through the seam a write
 * preview asks. The rule by itself: `packages/core/src/nameable-companies.test.ts`.
 * Over HTTP: `packages/qa/dogfood/test/name-only-reached-company-46272.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { MOVE_OWNING_COMPANY, markAppAutomationElevation } from '@objectstack/core';
import { OWNER_FIELD_DEF, OWNING_COMPANY_FIELD_DEF } from '@objectstack/spec/data';
import type { PermissionSet } from '@objectstack/spec/security';
import { renderOperationMessage } from '@objectstack/spec/system';
import { SecurityPlugin } from './security-plugin.js';

type Row = Record<string, any>;

const MAY = { allowRead: true, allowCreate: true, allowEdit: true, allowTransfer: true };
/** `line` follows its master, the account; no set names `ledger`. */
const set = (name: string, grant: Record<string, unknown> = {}, line: Record<string, unknown> = {}): PermissionSet =>
  ({ name, label: name, objects: { account: { ...MAY, ...grant }, line: { ...MAY, ...line } } }) as any;
const SETS = [
  set('member_default'), set('whole', { readScope: 'org', writeScope: 'org' }), set('all', { viewAllRecords: true, modifyAllRecords: true }),
  set('agent', { readScope: 'org', writeScope: 'org' }),
  set('lines_whole', {}, { readScope: 'org', writeScope: 'org' }), set('lines_all', {}, { viewAllRecords: true, modifyAllRecords: true }),
];
const unit = (id: string, kind: string, parent: string | null) =>
  ({ id, kind, parent_business_unit_id: parent, organization_id: 'org-1', active: true });
const TABLES: Record<string, Row[]> = {
  sys_business_unit: [unit('group', 'company', null), unit('east', 'company', 'group'), unit('south', 'company', 'group')],
  sys_business_unit_member: [['zhang', 'east'], ['chen', 'south'], ['boss', 'group']]
    .map(([user_id, business_unit_id]) => ({ user_id, business_unit_id, organization_id: 'org-1' })),
  sys_member: ['zhang', 'chen', 'boss'].map((user_id) => ({ id: user_id, user_id, organization_id: 'org-1', role: 'member' })),
};

async function boot({ record = { id: 'a1', owner_id: 'u9', owning_company_id: 'east', organization_id: 'org-1' } as Row, tables = TABLES } = {}) {
  const schema = (object: string): any => ({
    name: object,
    ...(object === 'line' ? { sharingModel: 'controlled_by_parent' } : {}),
    fields: {
      ...(object === 'line' ? { account: { type: 'master_detail', reference: 'account', required: true } } : {}),
      id: { type: 'text' }, name: { type: 'text' }, organization_id: { type: 'lookup', reference: 'sys_organization' },
      owner_id: OWNER_FIELD_DEF, owning_company_id: OWNING_COMPANY_FIELD_DEF,
    },
  });
  let middleware: any;
  let preview: any;
  /** What the caller itself reads of the record; the system always reads it. */
  let visible = true;
  const holds = (row: Row, where: Row = {}) => Object.entries(where).every(([key, want]) => {
    if (key.startsWith('$')) throw new Error(`mock find: the ${key} combinator is not implemented`);
    if (want === null || typeof want !== 'object') return (row[key] ?? null) === want;
    if (Object.keys(want).join() !== '$in') throw new Error(`mock find: unsupported operator in ${JSON.stringify(where)}`);
    return want.$in.includes(row[key]);
  });
  const find = vi.fn(async (object: string, query: any) => (tables[object] ?? []).filter((row) => holds(row, query?.where)));
  const services: Record<string, any> = {
    manifest: { register: vi.fn() },
    objectql: {
      registerMiddleware: (mw: any) => { middleware ??= mw; },
      registerWriteWallVerdict: (fn: any) => { preview = fn; },
      getSchema: schema,
      find,
      findOne: vi.fn(async (object: string, query: any) => {
        assertEngineFindOnePredicate(object, query as EngineFindOneQueryInput);
        return visible || query.context?.isSystem ? { ...record } : null;
      }),
    },
    metadata: { get: async (_type: string, name: string) => schema(name), list: async () => SETS },
    sharing: { checkEdit: vi.fn(async () => 'allow'), checkDelete: vi.fn(async () => 'abstain') },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx);
  await plugin.start(ctx);
  const run = async (opCtx: any, inside?: () => Promise<unknown>): Promise<'reached'> => {
    let reached = false;
    await middleware(opCtx, async () => {
      reached = true;
      await inside?.();
      const seam = opCtx.postHookWriteImageCheck;
      if (seam) { seam.honoured = true; await seam.evaluate([]); }
    });
    if (!reached) throw new Error('the middleware neither refused nor went on');
    return 'reached';
  };
  const as = (userId: string, more: Row = {}) => ({ userId, tenantId: 'org-1', positions: [], permissions: [], ...more });
  const moving = (who: string, to: string, more: Row = {}) => ({
    object: 'account', operation: 'update', data: { owning_company_id: to }, options: { where: { id: 'a1' }, [MOVE_OWNING_COMPANY]: true }, context: as(who, more),
  });
  return {
    find,
    hide: () => { visible = false; },
    create: (who: string, data: unknown, more: Row = {}, object = 'account') => run({ object, operation: 'insert', data, options: {}, context: as(who, more) }),
    createAs: (context: unknown, data: unknown, object = 'account') => run({ object, operation: 'insert', data, options: {}, context }),
    move: (who: string, to: string, more: Row = {}) => run(moving(who, to, more)),
    /** The move an app's own code makes as the caller, from inside a create of theirs. */
    moveInACreate: (who: string, to: string) =>
      run({ object: 'account', operation: 'insert', data: { name: 'n' }, options: {}, context: as(who) }, () => run(moving(who, to))),
    preview: (who: string, rows: Row[], more: Row = {}) => preview('account', 'insert', as(who, more), rows, rows),
  };
}

const named = (company: unknown) => ({ name: 'n', owning_company_id: company });
const refusal = (p: Promise<unknown>): Promise<any> => p.then(() => { throw new Error('expected a refusal'); }, (e) => e);
const DENIED = { code: 'PERMISSION_DENIED', field: 'owning_company_id' };
const ADMITTED = { admitted: true, judgesOrganization: false };
const MODIFY_ALL = { permissions: ['all'] };
const ORG_DEPTH = { permissions: ['whole'] };

describe('[#46272] the company a create names', () => {
  it('has to be reached, in every row of a bulk create; a row that names none is not asked', async () => {
    const { create } = await boot();
    expect(await create('zhang', named('east'))).toBe('reached');
    expect(await create('zhang', [named('east'), { name: 'none' }, named(null), named('')])).toBe('reached');
    expect(await refusal(create('zhang', named('south')))).toMatchObject(DENIED);
    expect(await refusal(create('zhang', [named('east'), named('south')]))).toMatchObject(DENIED);
    expect(await create('boss', [named('east'), named('south')])).toBe('reached');
  });

  it('is refused in one way, whether it is out of reach, names nothing or is no id, and in the caller\'s language', async () => {
    const { create } = await boot();
    const messages = await Promise.all(['south', 'nowhere', { $ne: 1 }].map(async (id) => (await refusal(create('zhang', named(id)))).message));
    expect(new Set(messages).size).toBe(1);
    expect((await refusal(create('zhang', named('south'), { locale: 'zh-CN' }))).userMessage)
      .toBe(renderOperationMessage({ messageKey: 'record_company_assign_denied' }, { locale: 'zh-CN' }));
  });

  it.each([['the write scope `org`', ORG_DEPTH], ['Modify All', MODIFY_ALL]])('is any under %s, and nobody is asked where they belong', async (_name, more) => {
    const { create, find } = await boot();
    expect(await create('nobody', named('south'), more)).toBe('reached');
    expect(find.mock.calls.map(([object]) => object)).not.toContain('sys_business_unit_member');
  });

  it('is any while the organization has fewer than two companies', async () => {
    const { create, find } = await boot({ tables: { ...TABLES, sys_business_unit: TABLES.sys_business_unit!.slice(0, 2) } });
    expect(await create('nobody', named('nowhere'))).toBe('reached');
    expect(find.mock.calls.map(([object]) => object)).not.toContain('sys_business_unit_member');
  });

  // The agent's own ceiling beside the person's reach is pinned over a real engine, in the dogfood suite.
  it('under a delegation is one the person reaches, whatever the agent may do', async () => {
    const { create } = await boot();
    const agent = { principalKind: 'agent', permissions: ['agent'], onBehalfOf: { userId: 'chen' } };
    expect(await create('bot', named('south'), agent)).toBe('reached');
    expect(await refusal(create('bot', named('east'), agent))).toMatchObject(DENIED);
  });

  it('on a detail that follows its master is judged by the write scope on the master, or by Modify All on the detail', async () => {
    const { create } = await boot();
    const line = (who: string, ...permissions: string[]) => create(who, { ...named('south'), account: 'a1' }, { permissions }, 'line');
    expect(await line('nobody', 'whole')).toBe('reached');
    expect(await line('nobody', 'all')).toBe('reached');
    expect(await line('nobody', 'lines_all')).toBe('reached');
    expect(await refusal(line('zhang', 'lines_whole')), 'a scope on the detail has no effect').toMatchObject(DENIED);
  });

  it('is the system\'s to name; an action\'s own code names what the person who started it could', async () => {
    const { create, createAs } = await boot();
    expect(await create('zhang', named('south'), { isSystem: true })).toBe('reached');
    const action = (userId: string, more: Row = {}) =>
      markAppAutomationElevation({ userId, tenantId: 'org-1', accessible_org_ids: ['org-1'], positions: [], permissions: [], ...more, isSystem: true }, 'action');
    expect(await createAs(action('zhang'), named('east'))).toBe('reached');
    expect(await createAs(action('zhang'), { name: 'none' })).toBe('reached');
    expect(await createAs(action('nobody', ORG_DEPTH), named('south'))).toBe('reached');
    expect(await refusal(createAs(action('zhang'), named('south')))).toMatchObject(DENIED);
    // On an object none of the person's sets names, a scope that nobody stated is none.
    expect(await createAs(action('zhang'), named('east'), 'ledger')).toBe('reached');
    expect(await refusal(createAs(action('zhang'), named('south'), 'ledger'))).toMatchObject(DENIED);
  });

  it('is judged row by row in a preview, in the words of the write', async () => {
    const { create, preview } = await boot();
    const said = (await refusal(create('zhang', named('south')))).userMessage;
    expect(await preview('zhang', [named('east'), named('south'), { name: 'none' }]))
      .toEqual([ADMITTED, { admitted: false, field: 'owning_company_id', code: 'PERMISSION_DENIED', message: said }, ADMITTED]);
    expect(await preview('zhang', [named('east')])).toEqual([ADMITTED]);
    expect(await preview('nobody', [named('south')], MODIFY_ALL)).toEqual([ADMITTED]);
  });
});

describe('[#46272] the companies a move goes between', () => {
  it('have both to be reached', async () => {
    const east = await boot();
    expect(await refusal(east.move('zhang', 'south'))).toMatchObject(DENIED);
    expect(await refusal(east.move('chen', 'south')), 'the record is in none of theirs').toMatchObject(DENIED);
    expect(await east.move('boss', 'south')).toBe('reached');
    for (const more of [ORG_DEPTH, MODIFY_ALL]) expect(await east.move('nobody', 'south', more)).toBe('reached');
  });

  it('a record without a company leaves none, and one of the group is for its top', async () => {
    const none = await boot({ record: { id: 'a1', owning_company_id: null, organization_id: 'org-1' } });
    expect(await none.move('zhang', 'east')).toBe('reached');
    expect(await refusal(none.move('zhang', 'south'))).toMatchObject(DENIED);
    const group = await boot({ record: { id: 'a1', owning_company_id: 'group', organization_id: 'org-1' } });
    expect(await refusal(group.move('zhang', 'east'))).toMatchObject(DENIED);
    expect(await group.move('boss', 'east')).toBe('reached');
  });

  it('answers not found for a record the caller cannot read', async () => {
    const { move, moveInACreate, hide } = await boot();
    expect(await refusal(moveInACreate('chen', 'south'))).toMatchObject(DENIED);
    hide();
    expect(await refusal(move('chen', 'south'))).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
    // The row question the middleware puts to a write the caller addressed is not
    // put to one inside it, so here the step's own read gives the answer.
    expect(await refusal(moveInACreate('chen', 'south'))).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
  });
});
