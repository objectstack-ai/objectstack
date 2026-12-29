// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule stops with the package that declares it: what a recipient reads after a
 * package is switched off, removed, switched on or upgraded on a running server
 * (`declared-source-follow.ts`), over one real database, everything bound by the plugin's
 * own start. The package doors announce `metadata:reloaded` after their change and wait for
 * it before they answer, so what holds when it returns holds at the answer.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SysQueue } from './objects/sys-queue.object.js';
import { SysQueueMember } from './objects/sys-queue-member.object.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { startPlugin, type PluginStartOptions, type StartedPlugin } from './__tests__/plugin-start.testkit.js';
import { DEAL, ORG, POSITION, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, UNIT, type UnitDatabase, type UnitServer } from './__tests__/unit-rule-pass.testkit.js';

const PACKAGE = 'com.example.app';
const OTHER_PACKAGE = 'com.example.other';
const RULE = 'shipped';
const QUEUE = 'desk';
const HOLDER = 'u_holder';

const KINDS = [
  { kind: 'people', sharedWith: { type: 'position', value: POSITION }, reader: HOLDER },
  { kind: 'a unit', sharedWith: { type: 'business_unit', value: UNIT }, reader: `${UNIT}_u0` },
  { kind: 'the unit on the record', sharedWith: { type: 'field', value: 'unit_id', expandAs: 'business_unit' }, reader: `${UNIT}_u0` },
] as const;

const ORGANIZATIONS = {
  name: 'sys_organization', label: 'Organization', isSystem: true, systemFields: { tenant: false }, fields: { name: { type: 'text', label: 'Name' } },
};

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`what is declared changes on a running server · ${database.id}`, { timeout: 60_000 }, () => {
    let t: UnitDatabase;
    let started: StartedPlugin[] = [];
    afterEach(async () => {
      vi.restoreAllMocks();
      for (const each of started) await each.plugin.destroy();
      started = [];
      // What the change left for the background is one queue for every server of this process.
      await ruleRegrantQueue.whenIdle();
      await t?.close();
    });
    beforeEach(async () => {
      t = await bootUnitDatabase(database, { unitRows: false, recordHooks: true });
      await organizations(t.one);
      await t.create(ORGANIZATIONS.name, { id: ORG, name: ORG });
      await t.unit(1);
      await t.create('sys_user_position', { id: 'up_1', user_id: HOLDER, position: POSITION, organization_id: ORG });
      for (const [id, stage] of [['d1', 'open'], ['d2', 'open'], ['d3', 'closed']]) {
        await t.create(DEAL, { id, stage, owner_id: 'u_owner', organization_id: ORG, unit_id: UNIT });
      }
    });

    const organizations = async (server: UnitServer) => {
      server.ql.registerObject(ORGANIZATIONS as never);
      await server.ql.syncObjectSchema(ORGANIZATIONS.name);
    };
    const registry = (server: UnitServer = t.one) => server.ql.registry as any;
    const declare = (type: string, item: Record<string, unknown>, packageId: string | null = PACKAGE, server?: UnitServer) => {
      const held = registry(server);
      if (packageId && !held.getPackage(packageId)) {
        held.installPackage({ id: packageId, name: packageId, version: '1.0.0', type: 'app' }, 'marketplace');
      }
      held.registerItem(type, item, 'name', packageId ?? undefined);
    };
    const rule = (sharedWith: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      name: RULE, label: 'Shipped', type: 'criteria', object: DEAL, condition: "record.stage == 'open'", accessLevel: 'read', active: true, sharedWith, ...extra,
    });
    const start = async (server: UnitServer = t.one, options?: PluginStartOptions) => {
      await organizations(server);
      const plugin = await startPlugin(server, options);
      started.push(plugin);
      await plugin.listening();
      return plugin;
    };
    /** A server with the queues' own tables, and a stored rule that shares with {@link QUEUE}. */
    const startWithQueues = async () => {
      for (const object of [SysQueue, SysQueueMember]) {
        t.one.ql.registerObject(object as never);
        await t.one.ql.syncObjectSchema(object.name);
      }
      await t.rule({ recipient_type: 'queue', recipient_id: QUEUE });
      declare('queue', { name: QUEUE, label: 'Desk', members: [{ type: 'position', value: POSITION }] });
      const plugin = await start(t.one, { init: true });
      expect(await reads(HOLDER)).toEqual(['d1', 'd2']);
      return plugin;
    };
    const reads = async (userId: string, server: UnitServer = t.one) => {
      const context = { userId, tenantId: ORG, organizationId: ORG, positions: [], permissions: [] };
      return ((await server.ql.find(DEAL, { fields: ['id'] } as never, { context } as never)) as any[]).map((row) => row.id).sort();
    };
    const save = (id: string, stage: string, server: UnitServer = t.one) =>
      server.ql.update(DEAL, { id, stage }, { context: SYSTEM } as never);
    const recorded = async () => (await t.read('sys_sharing_rule_backfill', { rule: RULE })).map((row) => row.version);
    /** The background pass of the rule has ended. */
    const settled = () => vi.waitFor(async () => expect(await recorded()).toHaveLength(1), { timeout: 20_000, interval: 20 });

    describe.each(KINDS)('a rule for $kind', ({ sharedWith, reader }) => {
      it('gives nothing once its package is off, and what it gives now once it is on again', async () => {
        declare('sharing_rule', rule(sharedWith));
        const plugin = await start();
        expect(await reads(reader)).toEqual(['d1', 'd2']);

        registry().disablePackage(PACKAGE);
        await plugin.trigger('metadata:reloaded');
        expect(await reads(reader)).toEqual([]);
        expect(await t.rowsOf(RULE)).toEqual([]);
        expect(await recorded()).toEqual([]);

        await save('d1', 'closed');
        await save('d3', 'open');
        expect(await reads(reader)).toEqual([]);

        registry().enablePackage(PACKAGE);
        await plugin.trigger('metadata:reloaded');
        expect(await reads(reader)).not.toContain('d1');
        await settled();
        expect(await reads(reader)).toEqual(['d2', 'd3']);
        expect(plugin.said('error')).toEqual([]);
      });

      it('gives nothing once its package is removed, on a server that starts without it either', async () => {
        declare('sharing_rule', rule(sharedWith));
        const plugin = await start();
        registry().uninstallPackage(PACKAGE);
        await plugin.trigger('metadata:reloaded');
        expect(await reads(reader)).toEqual([]);
        expect(await recorded()).toEqual([]);

        const next = await t.boot();
        await start(next);
        await save('d3', 'open', next);
        expect(await reads(reader, next)).toEqual([]);
        expect(await t.rowsOf(RULE)).toEqual([]);
      });

      it('gives what an upgrade left of it at the answer, and what the upgrade added after it', async () => {
        declare('sharing_rule', rule(sharedWith, { accessLevel: 'edit' }));
        const plugin = await start();
        expect((await t.rowsOf(RULE)).map((row) => row.access_level)).toEqual(['edit', 'edit']);
        const [before] = await recorded();

        await save('d2', 'closed');
        await save('d2', 'open');
        declare('sharing_rule', rule(sharedWith, { condition: "record.stage == 'closed'" }));
        await plugin.trigger('metadata:reloaded');
        expect((await reads(reader)).filter((id) => id !== 'd3')).toEqual([]);
        await settled();
        expect(await reads(reader)).toEqual(['d3']);
        expect((await t.rowsOf(RULE)).map((row) => row.access_level)).toEqual(['read']);
        expect(await recorded()).not.toEqual([before]);
      });

      it('keeps what it gives while the name is still declared elsewhere, and a stored rule keeps its own', async () => {
        await t.rule({ id: 'srule_1', name: 'mine', recipient_type: 'position', recipient_id: POSITION });
        declare('sharing_rule', rule(sharedWith));
        declare('sharing_rule', rule(sharedWith), null);
        const plugin = await start();
        const rows = await t.rowsOf(RULE);
        const mine = await t.rowsOf('srule_1');
        expect([rows.length, mine.length]).toEqual([2, 2]);

        registry().uninstallPackage(PACKAGE);
        await plugin.trigger('metadata:reloaded');
        expect(await t.rowsOf(RULE)).toEqual(rows);
        expect(await t.rowsOf('srule_1')).toEqual(mine);
      });
    });

    it.each([
      ['a unit', 'people', KINDS[1], KINDS[0]],
      ['people', 'the unit on the record', KINDS[0], KINDS[2]],
      ['the unit on the record', 'people', KINDS[2], KINDS[0]],
    ])('an upgrade that hands the rule from %s to %s takes it from the first', async (_from, _to, from, to) => {
      declare('sharing_rule', rule(from.sharedWith));
      const plugin = await start();
      expect(await reads(from.reader)).toEqual(['d1', 'd2']);
      declare('sharing_rule', rule(to.sharedWith));
      await plugin.trigger('metadata:reloaded');
      expect(await reads(from.reader)).toEqual([]);
      await settled();
      expect([await reads(from.reader), await reads(to.reader)]).toEqual([[], ['d1', 'd2']]);
    });

    it.each(KINDS)('a rule for $kind on an object that goes with the package leaves nothing and reports nothing', async ({ sharedWith }) => {
      const own = {
        name: 'app_note', label: 'Note', sharingModel: 'private',
        fields: {
          stage: { type: 'text', label: 'Stage' }, owner_id: { type: 'text', label: 'Owner' }, organization_id: { type: 'text', label: 'Organization' },
          unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Unit' },
        },
      };
      declare('sharing_rule', rule(sharedWith, { object: own.name }));
      registry().registerObject(own, PACKAGE);
      await t.one.ql.syncObjectSchema(own.name);
      await t.create(own.name, { id: 'n1', stage: 'open', owner_id: 'u_owner', organization_id: ORG, unit_id: UNIT });
      const plugin = await start();
      expect(await t.rowsOf(RULE)).toHaveLength(1);
      registry().uninstallPackage(PACKAGE);
      expect(registry().getObject(own.name)).toBeUndefined();
      await plugin.trigger('metadata:reloaded');
      expect(await t.rowsOf(RULE)).toEqual([]);
      expect(plugin.said('error')).toEqual([]);
    });

    it('a name that two packages declare gives nothing, and what the other declares once one is off', async () => {
      const position = { type: 'position', value: POSITION };
      declare('sharing_rule', rule(position));
      const plugin = await start();
      declare('sharing_rule', rule(position, { condition: "record.stage == 'closed'" }), OTHER_PACKAGE);
      await plugin.trigger('metadata:reloaded');
      expect(await reads(HOLDER)).toEqual([]);

      registry().disablePackage(PACKAGE);
      await plugin.trigger('metadata:reloaded');
      await settled();
      expect(await reads(HOLDER)).toEqual(['d3']);
    });

    it('a stored rule for a queue gives nothing once the package that declares the queue is off', async () => {
      const plugin = await startWithQueues();

      registry().disablePackage(PACKAGE);
      await plugin.trigger('metadata:reloaded');
      expect(await reads(HOLDER)).toEqual([]);

      await save('d1', 'closed');
      registry().enablePackage(PACKAGE);
      await plugin.trigger('metadata:reloaded');
      await vi.waitFor(async () => expect(await reads(HOLDER)).toEqual(['d2']), { timeout: 20_000, interval: 20 });
      expect(plugin.said('error')).toEqual([]);
    });

    it('a queue of the same name that the environment holds takes over', async () => {
      const plugin = await startWithQueues();
      await t.create('sys_queue', { id: 'q_1', name: QUEUE, label: 'Desk', organization_id: ORG });
      await t.create('sys_queue_member', { id: 'qm_1', queue: QUEUE, recipient_type: 'user', recipient_id: 'u_own', organization_id: ORG });

      registry().uninstallPackage(PACKAGE);
      await plugin.trigger('metadata:reloaded');
      expect(await reads(HOLDER)).toEqual([]);
      await vi.waitFor(async () => expect(await reads('u_own')).toEqual(['d1', 'd2']), { timeout: 20_000, interval: 20 });
    });

    it('takes no rule for gone while the start still loads the packages', async () => {
      const position = { type: 'position', value: POSITION };
      declare('sharing_rule', rule(position));
      await start();
      const rows = await t.rowsOf(RULE);

      const next = await t.boot();
      await start(next, {
        seeds: async (trigger) => {
          await trigger('metadata:reloaded');
          expect(await t.rowsOf(RULE)).toEqual(rows);
          declare('sharing_rule', rule(position), PACKAGE, next);
        },
      });
      expect(await t.rowsOf(RULE)).toEqual(rows);
      expect(await recorded()).toHaveLength(1);
    });

    it('says which rule kept its grants when they could not be withdrawn, and withdraws them at the next change', async () => {
      declare('sharing_rule', rule({ type: 'position', value: POSITION }));
      const plugin = await start();
      const remove = t.one.ql.delete.bind(t.one.ql);
      const failing = vi.spyOn(t.one.ql, 'delete').mockImplementation(((object: string, options: never) =>
        (object === 'sys_record_share' ? Promise.reject(new Error('the database is away')) : remove(object, options))) as never);
      registry().disablePackage(PACKAGE);
      await plugin.trigger('metadata:reloaded');
      expect(plugin.said('error').filter((line) => line.includes(`'${RULE}'`) && line.includes('no longer declared')).length).toBeGreaterThan(0);
      expect(await recorded()).toEqual([]);

      failing.mockRestore();
      await plugin.trigger('metadata:reloaded');
      expect(await reads(HOLDER)).toEqual([]);
    });

    it('leaves nothing of a pass that was still running when the rule went', async () => {
      declare('sharing_rule', rule({ type: 'position', value: POSITION }));
      const plugin = await start();
      const [row] = await t.rowsOf(RULE);
      const [version] = await t.read('sys_sharing_rule_backfill', { rule: RULE });
      let end = () => {};
      ruleRegrantQueue.enqueue(() => new Promise<void>((resolve) => { end = resolve; }));
      registry().disablePackage(PACKAGE);
      await plugin.trigger('metadata:reloaded');
      await t.create('sys_record_share', row!);
      await t.create('sys_sharing_rule_backfill', version!);
      end();
      await vi.waitFor(async () => expect([await t.rowsOf(RULE), await recorded()]).toEqual([[], []]), { timeout: 20_000, interval: 20 });
    });

    it('a change that touches no rule and no queue writes nothing', async () => {
      declare('sharing_rule', rule({ type: 'position', value: POSITION }));
      const plugin = await start();
      const before = [await t.rowsOf(RULE), await recorded()];
      const removed = vi.spyOn(t.one.ql, 'delete');
      await plugin.trigger('metadata:reloaded');
      expect(removed).not.toHaveBeenCalled();
      expect([await t.rowsOf(RULE), await recorded()]).toEqual(before);
    });
  });
}
