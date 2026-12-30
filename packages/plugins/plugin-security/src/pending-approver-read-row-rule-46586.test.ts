// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46586 · ruling 8183297368, option A] While an approval step waits on a
// person, that person reads the ONE record the request is about, whatever other
// permission sets they hold: a row rule of another set does not take it away.
//
// Every held set's row rules are collected together, so a set that only carries
// a rule narrows what another set grants. Each case below is the approver with
// and without such a second set, asked at every place a read door composes from:
// the engine (by id, list, count), the scope a bypassing door is handed
// (`getReadFilter`) and `security/explain`. The REST and MCP doors, the decision
// and the real approvals service are the dogfood pin's
// (`approval-pending-approver-row-rule-46586`).
//
// What stays is asked beside it: another record, the organization wall, a step
// that ended, a write, the fields hidden from the reader.

import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FilterCondition } from '@objectstack/spec/data';
import { SysRecordShare } from '@objectstack/plugin-sharing';
import { AuditPlugin } from '@objectstack/plugin-audit';
import * as IdentityObjects from '@objectstack/platform-objects/identity';
import { platformRulesRowsOf } from './platform-row-rules.js';
import { SysAccount, SysMember, SysOrganization, SysSession, SysUser } from '@objectstack/platform-objects/identity';
import { defaultPermissionSets } from './objects/index.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysPermissionSet, SysPosition, SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';
import { bootApprovals, closeEngines, grantsOf, outcome, textField, type ApprovalsFixture, type Harness } from './__tests__/pending-approver.testkit.js';

const SYS = { isSystem: true } as const;
const OTHER_ORG = 'org_other';
const MODELS = ['public_read', 'private'] as const;
const objectOf = (model: string) => `qa_rr_${model}`;
const OBJECTS = MODELS.map(objectOf);
/** Declares a default row scope, which applies where no held set has a rule. */
const SCOPED = 'qa_rr_scoped';

const on = <T,>(value: T) => Object.fromEntries([...OBJECTS, SCOPED].map((o) => [o, value]));
/** Names neither object: the step alone opens the record. */
const NO_GRANT = { name: 'qa_rr_no_grant', label: 'No grant', objects: { sys_user: { allowRead: true } } };
/** Every right on the objects, no row rule. */
const HOLDER = { name: 'qa_rr_holder', label: 'Holder', objects: on({ allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }) };
const rule = (using: string) => OBJECTS.map((object) => ({ name: `rows_${object}`, object, operation: 'select', using }));
/** A second set that grants nothing and only carries a row rule. */
const ruleOnly = (name: string, using: string) => ({ name: `qa_rr_${name}`, label: name, objects: {}, rowLevelSecurity: rule(using) });
/** Leaves the record out. */
const EAST = ruleOnly('east', "region == 'east'");
/** A sound rule over a list this approver has nothing in, so it matches no row. */
const EMPTY_LIST = ruleOnly('empty_list', 'region in current_user.org_user_ids');
/** Rules that cannot be judged: over a value the reader does not carry, and over a field the object does not have, in each place that is found. */
const NO_VALUE = ruleOnly('no_value', 'region == current_user.email');
const NO_FIELD = ruleOnly('no_field', "nope == 'east'");
const NO_FIELD_NEGATED = ruleOnly('no_field_negated', "!(nope == 'east')");
/** A grant and the rule in one set. */
const RULED_HOLDER = { ...HOLDER, name: 'qa_rr_ruled_holder', rowLevelSecurity: rule("region == 'east'") };
const PERMISSIONS = [...defaultPermissionSets, NO_GRANT, HOLDER, EAST, EMPTY_LIST, NO_VALUE, NO_FIELD, NO_FIELD_NEGATED, RULED_HOLDER];

const holding = (sets: string[], userId = 'u_approver', extra: Record<string, unknown> = {}) =>
  ({ userId, positions: [], permissions: sets, tenantId: DEFAULT_ORGANIZATION_ID, org_user_ids: [], ...extra });

/** `review` is what the step waits on, `other` its sibling, `mine` the approver's own row, the only one the rule admits. */
const ROWS = [['review', 'west', 'u_submitter'], ['other', 'west', 'u_submitter'], ['mine', 'east', 'u_approver']] as const;
const business = (name: string, sharingModel: string, over: Record<string, unknown> = {}) => ({
  name, label: name, sharingModel, ...over,
  fields: {
    name: textField('name'), region: textField('region'),
    cost: { ...textField('cost'), requiredPermissions: ['qa_rr_capability'] },
    digest: { ...textField('digest'), internal: true },
    memo: textField('memo'),
  },
});
const BUSINESS = [
  ...MODELS.map((model) => business(objectOf(model), model)),
  business(SCOPED, 'public_read', { defaultRowScope: { name: 'east_only', operation: 'select', using: "region == 'east'" } }),
];
const seedRows = async (engine: Parameters<ApprovalsFixture['seed']>[0]) => {
  for (const object of [...OBJECTS, SCOPED]) {
    for (const [id, region, owner_id] of ROWS) {
      await engine.insert(object, { id, name: id, region, cost: 'forty', digest: 'd1', memo: 'm', owner_id, organization_id: DEFAULT_ORGANIZATION_ID }, { context: SYS });
    }
  }
};
const boot = async (over: Partial<ApprovalsFixture> = {}): Promise<Harness> => {
  const h = await bootApprovals({
    permissions: PERMISSIONS, objects: [SysRecordShare, ...BUSINESS], fallbackPermissionSet: NO_GRANT.name, seed: seedRows, ...over,
  });
  for (const object of [...OBJECTS, SCOPED]) h.vouched[object] = grantsOf([['review', ['req_1']]]);
  return h;
};

/** The approver as a stored person holding `sets`, so that a question about them resolves what they hold. */
const approverOnFile = (sets: Array<{ name: string }>): Partial<ApprovalsFixture> => ({
  objects: [
    SysRecordShare, SysPosition, SysPermissionSet, SysPositionPermissionSet, SysUserPosition, SysUserPermissionSet,
    SysOrganization, SysUser, SysMember, ...BUSINESS,
  ],
  seed: async (engine) => {
    const put = (object: string, row: Record<string, unknown>) => engine.insert(object, row, { context: SYS });
    await put('sys_user', { id: 'u_approver', name: 'Approver', email: 'approver@example.test' });
    await put('sys_member', { id: 'm_approver', user_id: 'u_approver', organization_id: DEFAULT_ORGANIZATION_ID, role: 'member' });
    for (const { name } of sets) {
      await put('sys_permission_set', { id: `ps_${name}`, name, label: name, active: true, organization_id: DEFAULT_ORGANIZATION_ID });
      await put('sys_user_permission_set', { id: `ups_${name}`, user_id: 'u_approver', permission_set: name, organization_id: DEFAULT_ORGANIZATION_ID });
    }
    await seedRows(engine);
  },
});

/** What each read door answers `context` on `object`. */
async function doors(h: Harness, object: string, context: any) {
  const ids = (rows: any) => (Array.isArray(rows) ? rows : []).map((r: any) => String(r.id)).sort();
  const filter = await h.plugin.getReadFilter(object, context);
  const sees = async (recordId: string) =>
    ((await h.plugin.explainAccessForCaller({ object, operation: 'read', recordId }, context)) as any).record?.visible ?? false;
  return {
    byId: await outcome(async () => (await h.engine.findOne(object, { where: { id: 'review' }, context }))?.id ?? null),
    list: await outcome(async () => ids(await h.engine.find(object, { context }))),
    count: await outcome(async () => h.engine.count(object, { context })),
    underFilter: ids(await h.engine.find(object, { where: (filter ?? {}) as FilterCondition, context: SYS })),
    explained: [await sees('review'), await sees('other')],
  };
}
const reads = (...ids: string[]) => ({
  byId: { status: 200, value: ids.includes('review') ? 'review' : null },
  list: { status: 200, value: [...ids].sort() },
  count: { status: 200, value: ids.length },
  underFilter: [...ids].sort(),
  explained: [ids.includes('review'), ids.includes('other')],
});

afterEach(async () => {
  vi.restoreAllMocks();
  await closeEngines();
});

describe('[#46586] a row rule of another set does not take the record under review away from its approver', () => {
  for (const model of MODELS) {
    const object = objectOf(model);
    /** What the caller reads with no step waiting on them. */
    const own: Array<[held: Array<{ name: string }>, rows: string[]]> = [
      [[NO_GRANT], []],
      [[HOLDER], model === 'private' ? ['mine'] : ['mine', 'other', 'review']],
      [[NO_GRANT, EAST], []],
      [[HOLDER, EAST], ['mine']],
      [[HOLDER, RULED_HOLDER], ['mine']],
      [[RULED_HOLDER], ['mine']],
      [[HOLDER, EMPTY_LIST], []],
      [[HOLDER, EMPTY_LIST, EAST], ['mine']],
      [[HOLDER, NO_VALUE], []],
      [[HOLDER, NO_FIELD], []],
      [[HOLDER, NO_FIELD_NEGATED], []],
    ];
    for (const [held, rows] of own) {
      const names = held.map((s) => s.name);
      const pending = [...new Set([...rows, 'review'])].sort();
      it(`${model}, holding ${names.join(' and ')}: they read ${pending.join(', ')} and no other row, and lose the record with the step`, async () => {
        const h = await boot();
        expect(await doors(h, object, holding(names))).toEqual(reads(...pending));
        h.vouched[object] = new Map();
        const after = await doors(h, object, holding(names));
        // No set grants the object: the door refuses it whole again.
        if (names.includes(NO_GRANT.name)) expect([after.byId.status, after.list.status, after.count.status, after.explained]).toEqual([403, 403, 403, [false, false]]);
        else expect(after).toEqual(reads(...rows));
      });
    }
  }

  it("an object's own default row scope, which stands in for a missing rule, does not take it away either", async () => {
    const h = await boot();
    expect(await doors(h, SCOPED, holding([HOLDER.name]))).toEqual(reads('mine', 'review'));
    h.vouched[SCOPED] = new Map();
    expect(await doors(h, SCOPED, holding([HOLDER.name]))).toEqual(reads('mine'));
  });

  it('nobody else gains a row: a person no step waits on, a step handed to somebody else, a service that fails', async () => {
    const h = await boot();
    const sets = [HOLDER.name, EAST.name];
    for (const object of OBJECTS) {
      expect(await doors(h, object, holding(sets)), 'the control').toEqual(reads('mine', 'review'));
      const stranger = await doors(h, object, holding(sets, 'u_stranger'));
      expect(stranger.byId.value, object).toBeNull();
      expect(stranger.explained, object).toEqual([false, false]);
    }
    h.approvals.pendingApproverReadGrants.mockImplementation(async (object: string, context: any) =>
      String(context?.userId) === 'u_stranger' ? (h.vouched[object] ?? new Map()) : new Map());
    for (const object of OBJECTS) {
      expect(await doors(h, object, holding(sets)), 'who had the step').toEqual(reads('mine'));
      expect((await doors(h, object, holding(sets, 'u_stranger'))).byId.value, 'who has it now').toBe('review');
    }
    h.approvals.pendingApproverReadGrants.mockImplementation(async () => { throw new Error('approver index unavailable'); });
    for (const object of OBJECTS) expect(await doors(h, object, holding(sets)), 'the service fails').toEqual(reads('mine'));
  });

  it('a person someone else acts for: the same rows before and after', async () => {
    const h = await boot(approverOnFile([HOLDER, EAST]));
    // Their own row shows that they resolve.
    const acting = holding([HOLDER.name], 'u_agent', { onBehalfOf: { userId: 'u_approver' } });
    for (const object of OBJECTS) expect(await doors(h, object, acting), object).toEqual(reads('mine'));
    for (const object of OBJECTS) h.vouched[object] = new Map();
    for (const object of OBJECTS) expect(await doors(h, object, acting), object).toEqual(reads('mine'));
  });

  it('the organization wall stands, for the approver and for an administrator who may decide any request', async () => {
    const h = await boot({
      posture: 'isolated',
      seed: async (engine) => {
        for (const object of [...OBJECTS, SCOPED]) {
          for (const [id, organization_id] of [['review', DEFAULT_ORGANIZATION_ID], ['there', OTHER_ORG]]) {
            await engine.getDriverForObject(object)!.create(object, { id, name: id, region: 'west', owner_id: 'u_submitter', organization_id });
          }
        }
      },
    });
    // Were the approvals service to vouch across organizations (it does not), the wall would still refuse the row.
    h.approvals.pendingApproverReadGrants.mockImplementation(async () => grantsOf([['review', ['req_1']], ['there', ['req_2']]]));
    for (const object of OBJECTS) {
      for (const sets of [[NO_GRANT.name, EAST.name], [HOLDER.name, EAST.name], ['organization_admin', EAST.name]]) {
        const read = (tenantId: string) => doors(h, object, holding(sets, 'u_approver', { tenantId }));
        expect(await read(DEFAULT_ORGANIZATION_ID), `${object}: ${sets}`).toEqual(reads('review'));
        // At every door, also where the door is handed the filter and runs the read itself.
        expect(await read(OTHER_ORG), `${object}: ${sets}, in the other organization`)
          .toMatchObject({ byId: { status: 200, value: null }, list: { value: ['there'] }, count: { value: 1 }, underFilter: ['there'], explained: [false, false] });
      }
    }
    // A platform administrator, on an object that lets nobody cross the wall. Their override crosses it to decide, never to read.
    const operator = holding(['admin_full_access', EAST.name], 'u_approver', { posture: 'PLATFORM_ADMIN' });
    expect(await doors(h, objectOf('public_read'), operator)).toEqual(reads('review'));
  });

  describe('the record opens inside the reader\'s own organization, on every object', () => {
    /** Two objects whose records carry no organization of the platform's: one is bound to the reader's own by a rule, one by the object's default scope. */
    const bare = (name: string, over: Record<string, unknown> = {}) => ({
      name, label: name, sharingModel: 'public_read', systemFields: { tenant: false }, ...over, fields: { name: textField('name'), company: textField('company') },
    });
    const RULED = 'qa_rr_bare_ruled';
    const DEFAULTED = 'qa_rr_bare_defaulted';
    const OWN_COMPANY = 'company == current_user.organization_id';
    const BARE = [bare(RULED), bare(DEFAULTED, { defaultRowScope: { name: 'own_company', operation: 'select', using: OWN_COMPANY } })];
    const READER = { name: 'qa_rr_bare_reader', label: 'Reader', objects: { [RULED]: { allowRead: true }, [DEFAULTED]: { allowRead: true } } };
    const OWN = { name: 'qa_rr_bare_own', label: 'Own', objects: {}, rowLevelSecurity: [{ name: 'own', object: RULED, operation: 'select', using: OWN_COMPANY }] };
    const setup = (posture: 'single' | 'isolated') => boot({
      posture,
      permissions: [...PERMISSIONS, READER, OWN],
      objects: [SysRecordShare, ...BARE, ...BUSINESS],
      seed: async (engine) => {
        const put = (object: string, row: Record<string, unknown>) => engine.getDriverForObject(object)!.create(object, row);
        for (const object of [RULED, DEFAULTED]) {
          await put(object, { id: 'here', name: 'here', company: DEFAULT_ORGANIZATION_ID });
          await put(object, { id: 'review', name: 'review', company: OTHER_ORG });
        }
      },
    });
    const reader = holding(['member_default', READER.name, OWN.name]);

    it('where organizations are kept apart, a step adds no record of another one', async () => {
      const h = await setup('isolated');
      for (const object of [RULED, DEFAULTED]) {
        const before = await doors(h, object, reader);
        expect(before.byId.value, `${object}: the control`).toBeNull();
        expect(before.list.value, `${object}: the control`).toEqual(['here']);
        h.vouched[object] = grantsOf([['review', ['req_1']]]);
        expect(await doors(h, object, reader), object).toEqual(before);
      }
    });

    it('in a deployment of one organization the record opens there as on any object', async () => {
      const h = await setup('single');
      for (const object of [RULED, DEFAULTED]) {
        h.vouched[object] = grantsOf([['review', ['req_1']]]);
        expect((await doors(h, object, reader)).byId, object).toEqual({ status: 200, value: 'review' });
      }
    });
  });

  it('reads only: no write lands, and one by id says "refused" where it said "not found"', async () => {
    const [pending, none] = [await boot(), await boot()];
    for (const object of OBJECTS) none.vouched[object] = new Map();
    const context = holding([HOLDER.name, EAST.name]);
    const stored = async (h: Harness, object: string) => (await h.engine.find(object, { context: SYS })).map((r: any) => `${r.id}=${r.name}/${r.owner_id}`).sort();
    for (const object of OBJECTS) {
      const before = await stored(pending, object);
      const byId: Array<(h: Harness) => Promise<unknown>> = [
        (h) => h.engine.update(object, { id: 'review', name: 'x' }, { context }),
        (h) => h.engine.update(object, { id: 'review', owner_id: 'u_approver' }, { context }),
        (h) => h.engine.delete(object, { where: { id: 'review' }, context }),
      ];
      for (const write of byId) {
        expect((await outcome(() => write(none))).status).toBe(404);
        expect(await outcome(() => write(pending))).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
      }
      const byCondition: Array<(h: Harness) => Promise<unknown>> = [
        (h) => h.engine.update(object, { name: 'x' }, { where: { name: 'review' }, multi: true, context } as any),
        (h) => h.engine.delete(object, { where: { name: 'review' }, multi: true, context } as any),
      ];
      for (const write of byCondition) expect(await outcome(() => write(pending))).toEqual(await outcome(() => write(none)));
      expect(await stored(pending, object)).toEqual(before);
      expect(await pending.plugin.canExport(object, context)).toBe(await none.plugin.canExport(object, context));
    }
  });

  it('the fields hidden from them stay hidden', async () => {
    const masked = { ...EAST, name: 'qa_rr_masked', fields: Object.fromEntries(OBJECTS.map((o) => [`${o}.memo`, { readable: false, editable: false }])) };
    const h = await boot({ permissions: [...PERMISSIONS, masked] });
    const context = holding([HOLDER.name, masked.name]);
    for (const object of OBJECTS) {
      const [stored]: any[] = await h.engine.getDriverForObject(object)!.find(object, { where: { id: 'review' } });
      expect([stored.cost, stored.digest, stored.memo], 'the control: all are stored').toEqual(['forty', 'd1', 'm']);
      const row: any = await h.engine.findOne(object, { where: { id: 'review' }, context });
      expect(row?.name).toBe('review');
      for (const field of ['cost', 'digest', 'memo']) expect(row, `${object}.${field}`).not.toHaveProperty(field);
    }
  });

  describe("the platform's own rules on accounts and sign-ins stay as they are", () => {
    const TABLES = ['sys_user', 'sys_session', 'sys_account'];
    const RULES = { name: 'qa_rr_on_tables', label: 'On tables', objects: {}, rowLevelSecurity: [...TABLES, 'sys_organization'].map((object) => ({ name: `on_${object}`, object, operation: 'select', using: "id == 'nobody'" })) };
    /** An approver, an administrator who may decide any request, and one whose other set rules these tables too. */
    const READERS = [['member_default'], ['member_default', 'organization_admin'], ['member_default', RULES.name], [RULES.name]];
    it('every table the platform gives a row rule or a row scope is told as its own, and an object of an app is not', async () => {
      const scope = { name: 'own', operation: 'select', using: 'user_id == current_user.id' };
      const register = vi.fn();
      await new AuditPlugin().init({ logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }, hook: vi.fn(), registerService: vi.fn(), getService: () => ({ register }) } as any);
      const audit = register.mock.calls.flatMap(([manifest]) => manifest.objects ?? []);
      expect(audit.filter((o: any) => o.defaultRowScope).map((o: any) => o.name)).toContain('sys_audit_checkpoint');
      const scoped = [...Object.values(IdentityObjects), ...audit]
        .filter((o: any) => o?.name && o.defaultRowScope) as unknown as Array<{ name: string }>;
      expect(scoped.length).toBeGreaterThan(20);
      expect(scoped.filter((o) => !platformRulesRowsOf(o.name, o)).map((o) => o.name)).toEqual([]);
      // By a rule of a shipped set alone, one written for `select` and one for `all`.
      for (const name of ['sys_member', 'sys_invitation', 'sys_team', 'sys_audit_log', 'sys_inbox_message', 'sys_notification_preference']) {
        expect(platformRulesRowsOf(name, null), name).toBe(true);
      }
      // A platform table without a rule or a scope of the platform's has nothing to keep.
      expect(platformRulesRowsOf('sys_example', { name: 'sys_example', isSystem: true })).toBe(false);
      expect(platformRulesRowsOf('sys_example', { name: 'sys_example', isSystem: true, defaultRowScope: scope })).toBe(true);
      for (const object of BUSINESS) expect(platformRulesRowsOf(object.name, object), object.name).toBe(false);
      for (const managedBy of ['platform', 'config', 'system-data', 'synced', 'engine-owned', 'append-only']) {
        expect(platformRulesRowsOf('crm_order', { name: 'crm_order', managedBy, defaultRowScope: scope }), managedBy).toBe(false);
      }
    });

    it("an app's own object that a job fills opens to its approver beside its default row scope", async () => {
      const h = await boot({ objects: [SysRecordShare, ...BUSINESS.map((o) => (o.name === SCOPED ? { ...o, managedBy: 'synced', fields: { ...o.fields, owner_id: textField('owner_id') } } : o))] });
      expect(await doors(h, SCOPED, holding([HOLDER.name]))).toEqual(reads('mine', 'review'));
      h.vouched[SCOPED] = new Map();
      expect(await doors(h, SCOPED, holding([HOLDER.name]))).toEqual(reads('mine'));
    });

    for (const posture of ['single', 'isolated'] as const) {
      it(`${posture}: a step on another person's row opens nothing there`, async () => {
        const h = await boot({
          posture,
          permissions: [...PERMISSIONS, RULES],
          objects: [SysRecordShare, SysUser, SysSession, SysAccount, SysOrganization, ...BUSINESS],
          seed: async (engine) => {
            const put = (object: string, row: Record<string, unknown>) => engine.getDriverForObject(object)!.create(object, row);
            await put('sys_organization', { id: 'review', name: 'Other', slug: 'other' });
            for (const [id, user_id] of [['review', 'u_submitter'], ['mine', 'u_approver']]) {
              await put('sys_user', { id: id === 'mine' ? user_id : id, name: id, email: `${id}@example.test` });
              await put('sys_session', { id, user_id, token: `secret_${id}`, expires_at: '2099-01-01T00:00:00.000Z' });
              await put('sys_account', { id, user_id, provider_id: 'credential', account_id: id });
            }
          },
        });
        for (const sets of READERS) {
          // Without a wall between organizations, the organizations themselves are open to read.
          for (const object of posture === 'single' ? TABLES : [...TABLES, 'sys_organization']) {
            const context = holding(sets);
            h.vouched[object] = new Map();
            const before = await doors(h, object, context);
            expect(before.byId.value ?? null, `${object}: ${sets}, the control`).toBeNull();
            h.vouched[object] = grantsOf([['review', ['req_1']]]);
            expect(await doors(h, object, context), `${object}: ${sets}`).toEqual(before);
          }
        }
        h.vouched.sys_session = grantsOf([['review', ['req_1']]]);
        expect((await doors(h, 'sys_session', holding(['member_default']))).list, 'their own is still theirs').toEqual({ status: 200, value: ['mine'] });
      });
    }
  });
});

describe('[#46586] explain says which of the two opened the record', () => {
  const rls = async (h: Harness, object: string, recordId: string, sets: Array<{ name: string }>) => {
    const said: any = await h.plugin.explainAccessForCaller({ object, operation: 'read', recordId }, holding(sets.map((s) => s.name)));
    return { visible: said.record.visible, readFilter: said.readFilter, ...said.layers.find((l: any) => l.layer === 'rls').record };
  };
  const effects = (said: any) => said.rules.map((r: any) => [r.kind, r.effect]);

  it('the row rule is reported as leaving the record out, and the request as what admits it', async () => {
    const h = await boot();
    for (const object of OBJECTS) {
      const said = await rls(h, object, 'review', [HOLDER, EAST]);
      expect(said, object).toMatchObject({
        visible: true,
        outcome: 'admitted',
        rules: [
          { kind: 'rls_policy', name: 'business_rls', predicate: { region: 'east' }, effect: 'excludes' },
          { kind: 'record_share', name: 'req_1', grants: 'read', via: 'approval request req_1', effect: 'admits' },
        ],
      });
      expect(said.detail).toContain('approval request req_1');
      expect(JSON.stringify(said.readFilter), "the published filter is the door's").toContain('review');
    }
  });

  it('a rule that admits nobody is reported as it stands, and the request beside it', async () => {
    const h = await boot();
    for (const object of OBJECTS) {
      const said = await rls(h, object, 'review', [HOLDER, EMPTY_LIST]);
      expect([said.visible, effects(said)], object).toEqual([true, [['rls_policy', 'excludes'], ['record_share', 'admits']]]);
      expect(said.readFilter, 'the vouched record alone').toEqual({ id: { $in: ['review'] } });
      expect(said.detail).toContain('DENY ALL');
      expect(said.detail).toContain('approval request req_1');
    }
  });

  it('an administrator who asks about the approver is told what the rules answer, for a record the step opens and for one it does not', async () => {
    const h = await boot(approverOnFile([HOLDER, NO_FIELD]));
    const about = async (object: string, recordId: string) => {
      const said: any = await h.plugin.explainAccessForCaller(
        { object, operation: 'read', recordId, userId: 'u_approver' }, holding(['admin_full_access'], 'u_admin', { posture: 'PLATFORM_ADMIN' }),
      );
      return said.layers.find((l: any) => l.layer === 'rls').record;
    };
    for (const object of OBJECTS) {
      const other = await about(object, 'other');
      expect([other.outcome, effects(other)], object).toEqual(['excluded', [['rls_policy', 'excludes']]]);
      expect(other.detail).toContain('DENY ALL');
      expect(JSON.stringify(other.rules), "the rule's own predicate").not.toContain('review');
      expect((await about(object, 'review')).outcome, object).toBe('admitted');
    }
  });

  it('a request that cannot be named is still told as a step', async () => {
    const h = await boot();
    vi.spyOn(h.sharing!, 'listApprovalReadGrants').mockResolvedValue([]);
    const said = await rls(h, objectOf('public_read'), 'review', [HOLDER, EAST]);
    expect([said.visible, effects(said)]).toEqual([true, [['rls_policy', 'excludes']]]);
    expect(said.detail).toContain('Read is granted via a pending approval step');
  });

  it('a row the rule admits is told as before, and another row is still not theirs to see', async () => {
    const h = await boot();
    for (const object of OBJECTS) {
      const mine = await rls(h, object, 'mine', [HOLDER, EAST]);
      expect([mine.visible, effects(mine)], object).toEqual([true, [['rls_policy', 'admits']]]);
      // Answered as the door answers it: not returned to this asker, and no more said.
      const other = await rls(h, object, 'other', [HOLDER, EAST]);
      expect([other.visible, other.rules], object).toEqual([false, []]);
    }
  });

  it("an object's default row scope is still named as the object's", async () => {
    const h = await boot();
    const said = await rls(h, SCOPED, 'review', [HOLDER]);
    expect(said.rules).toMatchObject([
      { kind: 'rls_policy', name: 'east_only', via: 'object_default', effect: 'excludes' },
      { kind: 'record_share', name: 'req_1', effect: 'admits' },
    ]);
  });
});
