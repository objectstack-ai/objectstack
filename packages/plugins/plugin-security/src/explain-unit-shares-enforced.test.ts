// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D4] The access explanation of a record shared with a business unit
 * says what the server does: admitted, by which rule, through which unit and at
 * which width, or why a unit's row does not apply.
 *
 * On a REAL kernel (`ObjectQLPlugin`, `SharingServicePlugin`, `SecurityPlugin`)
 * over a `SqlDriver` on in-memory SQLite, asked through the registered
 * `security` service. Units, memberships and grant rows are written through the
 * driver, below every hook. The last suite holds the explanation to the
 * person's own list, on drawn trees.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema, type ExplainDecision, type ExplainOperation } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';

const ORG = 'org_units';
const DEAL = 'units_deal';
const ANN = 'usr_ann';
const OWNER = 'usr_owner';

const MEMBER_SET = PermissionSetSchema.parse({
  name: 'units_member', label: 'Units member',
  objects: { [DEAL]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});
/** Explains other people's access, and reads every record: only such an asker is told of a record the person cannot see. */
const ADMIN_SET = PermissionSetSchema.parse({
  name: 'units_admin', label: 'Units admin', systemPermissions: ['manage_users'],
  objects: { [DEAL]: { allowRead: true, viewAllRecords: true }, sys_business_unit: { allowRead: true } },
});
/** Explains other people's access, and reads the records a member reads. */
const HELPDESK_SET = PermissionSetSchema.parse({
  name: 'units_helpdesk', label: 'Units helpdesk', systemPermissions: ['manage_users'],
  objects: { [DEAL]: { allowRead: true }, sys_business_unit: { allowRead: true } },
});
/** As {@link ADMIN_SET}, and may not read business units, as a member may not. */
const AUDITOR_SET = PermissionSetSchema.parse({
  name: 'units_auditor', label: 'Units auditor', systemPermissions: ['manage_users'],
  objects: { [DEAL]: { allowRead: true, viewAllRecords: true } },
});

let driver: SqlDriver;
let kernel: ObjectKernel;
let ql: ObjectQL;
let security: { explain(request: Record<string, unknown>, context: unknown): Promise<ExplainDecision> };

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  await kernel.use({
    name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
    async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
  } as Plugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.units.objects', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      const manifest = ctx.getService<{ register(m: unknown): unknown }>('manifest');
      manifest.register({ id: 'test.units.identity', namespace: 'sys', version: '1.0.0', type: 'plugin', name: 'Identity', objects: [SysUser, SysMember, SysOrganization] });
      manifest.register({
        id: 'test.units.app', namespace: 'units', version: '1.0.0', type: 'app', name: 'Units app',
        objects: [{
          name: DEAL, label: 'Deal', sharingModel: 'private',
          fields: { title: { type: 'text', label: 'Title' }, owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' } },
        }],
      });
    },
  } as Plugin);
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.use(new SecurityPlugin({ defaultPermissionSets: [MEMBER_SET, ADMIN_SET, HELPDESK_SET, AUDITOR_SET], fallbackPermissionSet: MEMBER_SET.name }));
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  security = kernel.getService('security');
  await write('sys_organization', { id: ORG, name: 'Units', slug: 'units' });
  for (const id of [ANN, OWNER]) {
    await write('sys_user', { id, name: id, email: `${id}@units.test`, email_verified: true });
    await write('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' });
  }
});
afterAll(async () => { await kernel.shutdown(); });
afterEach(async () => {
  for (const table of ['sys_record_share', 'sys_business_unit_member', 'sys_business_unit', 'sys_sharing_rule', DEAL]) {
    await driver.execute(`DELETE FROM ${table}`);
  }
});

const write = (object: string, row: Record<string, unknown>) => driver.create(object, row as never);
const unit = (id: string, parent: string | null = null) => write('sys_business_unit', {
  id, name: `Unit ${id}`, kind: 'department', active: true, parent_business_unit_id: parent, organization_id: ORG,
});
const join = (user: string, unitId: string) =>
  write('sys_business_unit_member', { id: `${user}-${unitId}`, user_id: user, business_unit_id: unitId, organization_id: ORG });
const deal = (id: string) => write(DEAL, { id, title: id, owner_id: OWNER, organization_id: ORG });
let rows = 0;
const share = (record: string, type: string, recipient: string, extra: Record<string, unknown> = {}) => write('sys_record_share', {
  id: `s${++rows}`, grant_key: `k${rows}`, object_name: DEAL, record_id: record, recipient_type: type, recipient_id: recipient,
  access_level: 'read', source: 'rule', source_id: 'rule_east', organization_id: ORG, ...extra,
});

const as = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [MEMBER_SET.name] });
const ADMIN = { userId: 'usr_admin', tenantId: ORG, positions: [], permissions: [ADMIN_SET.name] };
/** Ann's access to one record, asked by the administrator. */
const explain = (recordId: string, operation: ExplainOperation = 'read') =>
  security.explain({ object: DEAL, operation, recordId, userId: ANN }, ADMIN);
/** The sharing layer's answer about one record. */
const sharingOf = async (recordId: string, operation?: ExplainOperation) => {
  const decision = await explain(recordId, operation);
  return { visible: decision.record?.visible, ...decision.layers.find(({ layer }) => layer === 'sharing')!.record! };
};
const listed = async () =>
  ((await ql.find(DEAL, { fields: ['id'] }, { context: as(ANN) } as never)) as Array<{ id: string }>).map(({ id }) => id).sort();

describe('[ADR-0170 D4] explain: a record shared with a business unit', () => {
  it('a member of the unit is admitted, and the answer names the rule, the unit and the width', async () => {
    await unit('east');
    await join(ANN, 'east');
    await deal('d1');
    await write('sys_sharing_rule', {
      id: 'rule_east', name: 'east_deals', label: 'East deals', object_name: DEAL, recipient_type: 'business_unit', recipient_id: 'east',
      access_level: 'read', active: true, organization_id: ORG,
    });
    await share('d1', 'business_unit', 'east');
    const answer = await sharingOf('d1');
    expect(answer).toMatchObject({ visible: true, outcome: 'admitted' });
    expect(answer.rules).toEqual([
      { kind: 'sharing_rule', name: 'east_deals', grants: 'read', via: 'members of unit "Unit east"', effect: 'admits' },
    ]);
    expect(answer.detail).toContain('Sharing rule "east_deals" shares it with members of unit "Unit east", and the person is one of them.');
    expect(await listed()).toEqual(['d1']);
  });

  it('a member of a unit below is admitted by the wide row and not by the narrow one', async () => {
    await unit('east');
    await unit('shop', 'east');
    await join(ANN, 'shop');
    for (const id of ['narrow', 'wide']) await deal(id);
    await share('narrow', 'business_unit', 'east');
    await share('wide', 'unit_and_subordinates', 'east');

    const wide = await sharingOf('wide');
    expect(wide).toMatchObject({ visible: true, outcome: 'admitted', rules: [{ effect: 'admits', via: 'unit "Unit east" and below' }] });
    expect(wide.detail).toContain('unit "Unit east" and below, and the person belongs to one of these units.');
    const narrow = await sharingOf('narrow');
    expect(narrow).toMatchObject({
      visible: false, outcome: 'excluded',
      rules: [{ effect: 'neutral', via: 'members of unit "Unit east"' }],
    });
    expect(narrow.detail).toContain('It is shared with business units the person does not belong to: members of unit "Unit east".');
    expect(await listed()).toEqual(['wide']);
  });

  it('a row no rule wrote gives nothing, and says so', async () => {
    await unit('east');
    await join(ANN, 'east');
    await deal('d1');
    await share('d1', 'business_unit', 'east', { source: 'manual', source_id: null });
    const answer = await sharingOf('d1');
    expect(answer).toMatchObject({ visible: false, outcome: 'excluded', rules: [{ effect: 'neutral', via: 'members of unit "Unit east"' }] });
    expect(answer.detail).toContain('Rows no sharing rule wrote give a business unit nothing: members of unit "Unit east".');
    expect(await listed()).toEqual([]);
  });

  it('an edit row opens an update and is named there; a read row opens none and is not', async () => {
    await unit('east');
    await join(ANN, 'east');
    for (const id of ['reads', 'edits']) await deal(id);
    await share('reads', 'business_unit', 'east');
    await share('edits', 'business_unit', 'east', { access_level: 'edit' });
    const edits = await sharingOf('edits', 'update');
    expect(edits).toMatchObject({ visible: true, outcome: 'admitted' });
    expect(edits.detail).toContain('members of unit "Unit east"');
    const reads = await sharingOf('reads', 'update');
    expect(reads.outcome).toBe('excluded');
    expect(reads.detail).not.toContain('Unit east');
  });

  it('names a unit by its id to an asker who may not read business units', async () => {
    await unit('east');
    await join(ANN, 'east');
    await deal('d1');
    await share('d1', 'business_unit', 'east');
    const auditor = { ...ADMIN, userId: 'usr_auditor', permissions: [AUDITOR_SET.name] };
    const decision = await security.explain({ object: DEAL, operation: 'read', recordId: 'd1', userId: ANN }, auditor);
    const { record } = decision.layers.find(({ layer }) => layer === 'sharing')!;
    expect(record).toMatchObject({ outcome: 'admitted', rules: [{ via: 'members of unit "east"', effect: 'admits' }] });
    expect(JSON.stringify(decision)).not.toContain('Unit east');
  });

  describe('an asker who cannot read the record is answered as for an id no record has', () => {
    const HELPDESK = { userId: 'usr_helpdesk', tenantId: ORG, positions: [], permissions: [HELPDESK_SET.name] };
    /** The whole answer, with the id asked about taken out of it. */
    const answer = async (request: Record<string, unknown>, context: unknown, id: string) =>
      JSON.stringify(await security.explain({ object: DEAL, ...request }, context)).replaceAll(id, 'ID');
    const stored = async (unitId: string) => {
      await unit('east');
      await unit('west');
      await join(ANN, 'east');
      await deal('d1');
      await write('sys_sharing_rule', {
        id: 'rule_east', name: 'east_deals', label: 'East deals', object_name: DEAL, recipient_type: 'business_unit', recipient_id: unitId,
        access_level: 'edit', active: true, organization_id: ORG,
      });
      await share('d1', 'business_unit', unitId, { access_level: 'edit' });
    };

    it.each(['read', 'update', 'delete', 'transfer'] as const)('on their own %s: no rule, no unit', async (operation) => {
      await stored('west');
      const about = (recordId: string) => answer({ operation, recordId }, as(ANN), recordId);
      expect(await about('d1')).toBe(await about('d0'));
      expect(await about('d1')).not.toMatch(/west|rule_east|east_deals|share\(s\)/i);
      const batch = await security.explain({ object: DEAL, operation, recordIds: ['d1', 'd0'] }, as(ANN));
      expect(JSON.stringify(batch)).not.toMatch(/west|rule_east|east_deals/i);
    });

    it.each(['read', 'update'] as const)('on the %s of a person the unit row does admit', async (operation) => {
      await stored('east');
      expect((await sharingOf('d1', operation)).rules).toMatchObject([{ name: 'east_deals', effect: 'admits' }]);
      const about = (recordId: string) => answer({ operation, recordId, userId: ANN }, HELPDESK, recordId);
      expect(await about('d1')).toBe(await about('d0'));
      expect(await about('d1')).not.toMatch(/Unit east|rule_east|east_deals/);
    });
  });

  it('reads the units once for a batch of records', async () => {
    await unit('east');
    await join(ANN, 'east');
    for (const id of ['d1', 'd2', 'd3']) {
      await deal(id);
      await share(id, 'business_unit', 'east');
    }
    const forOperation = vi.spyOn(kernel.getService<{ forOperation(): unknown }>('unitGrants'), 'forOperation');
    try {
      const { records } = await security.explain({ object: DEAL, operation: 'read', recordIds: ['d1', 'd2', 'd3'] }, as(ANN));
      expect(records!.map(({ visible }) => visible)).toEqual([true, true, true]);
      expect(forOperation).toHaveBeenCalledTimes(1);
    } finally {
      forOperation.mockRestore();
    }
  });
});

describe('[ADR-0170 D4] explain equals the list', () => {
  const seen = new Set<string>();
  /** A small seeded generator, so a failing draw is the same draw again. */
  const drawFrom = (seed: number) => (below: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return (seed >>> 8) % below;
  };

  it.each(Array.from({ length: 25 }, (_, index) => index + 1))('on drawn tree %i', async (seed) => {
    const draw = drawFrom(seed);
    const units = Array.from({ length: 6 }, (_, index) => `u${index}`);
    for (const [index, id] of units.entries()) {
      await write('sys_business_unit', {
        id, name: id, kind: 'department', active: draw(6) !== 0, organization_id: ORG,
        parent_business_unit_id: index > 0 && draw(4) !== 0 ? units[draw(index)] : null,
      });
    }
    for (const id of new Set([units[draw(6)]!, units[draw(6)]!])) await join(ANN, id);
    const records = Array.from({ length: 8 }, (_, index) => `d${index}`);
    for (const id of records) {
      await deal(id);
      for (let grant = draw(3); grant > 0; grant--) {
        await share(id, draw(2) ? 'business_unit' : 'unit_and_subordinates', units[draw(6)]!, draw(5) === 0 ? { source: 'manual' } : {});
      }
    }
    const { records: verdicts } = await security.explain({ object: DEAL, operation: 'read', recordIds: records }, as(ANN));
    expect(verdicts!.filter(({ visible }) => visible).map(({ recordId }) => recordId)).toEqual(await listed());
    for (const id of records) {
      const { visible, rules } = await sharingOf(id);
      expect((rules ?? []).some(({ effect }) => effect === 'admits'), `${id}: a row that admits`).toBe(visible);
      for (const { effect } of rules ?? []) seen.add(`${visible}:${effect}`);
    }
  });

  it('control: the trees held admitted and refused records, each with rows that apply and rows that do not', () => {
    expect([...seen].sort()).toEqual(['false:neutral', 'true:admits', 'true:neutral']);
  });
});
