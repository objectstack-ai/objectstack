// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172] A sharing rule that takes its business unit from the record, as a server serves
 * it: everything here is bound by the plugin's own start, over one real database, and where
 * a case asks for it with a server of an earlier release beside it. The earlier release is a
 * server of this one that does not serve such a rule: a save there takes the row away.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindHooksToEngine } from '@objectstack/objectql';
import { RECORD_UNIT_HOOK_PACKAGE } from './record-unit-hooks.js';
import { storingPersonRows } from './unit-row-storage.testkit.js';
import { UNIT_ROW_UPKEEP_INTERVAL_MS, UNIT_ROW_UPKEEP_JOB_NAME, type UnitRowUpkeep } from './unit-row-upgrade.js';
import { keepRuleVersions, startPlugin, type PluginStartOptions, type StartedPlugin } from './__tests__/plugin-start.testkit.js';
import { DEAL, IN_ORG, ORG, ORG_B, SYSTEM } from './__tests__/rule-pass.testkit.js';
import {
  bootUnitDatabase, DATABASES, DECLARED, declaredRule, RULE, type UnitDatabase, type UnitServer,
} from './__tests__/unit-rule-pass.testkit.js';

const EAST = 'bu_east';
const SOUTH = 'bu_south';
const LATE = 'record_unit_late';
const QUIET = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const BY_FIELD = { recipient_type: 'field', recipient_id: 'unit_id', recipient_expand_as: 'business_unit' };
/** One declaration, as a package writes it for this server and as the service of the earlier release reads it. */
const DECLARATION = {
  name: DECLARED, label: 'Declared open', type: 'criteria', object: DEAL, condition: "record.stage == 'open'", accessLevel: 'read', active: true,
  sharedWith: { type: 'field', value: 'unit_id', expandAs: 'business_unit' },
};
const AS_READ = declaredRule({ recipientType: 'field', recipientId: 'unit_id', expandAs: 'business_unit' } as never);

const text = (label: string) => ({ type: 'text', label });
/** A start asks it where the declared rules are served; without it, nowhere is known. */
const ORGANIZATIONS = { name: 'sys_organization', label: 'Organization', isSystem: true, systemFields: { tenant: false }, fields: { name: text('Name') } };
const served = async (server: UnitServer) => {
  server.ql.registerObject(ORGANIZATIONS as never);
  await server.ql.syncObjectSchema(ORGANIZATIONS.name);
};
/** An object the application adds while the server runs, with or without a field that names a unit. */
const late = (unit: boolean) => ({
  name: LATE, label: 'Late', sharingModel: 'private',
  fields: {
    stage: text('Stage'), owner_id: text('Owner'), organization_id: text('Organization'),
    unit_id: unit ? { type: 'lookup', reference: 'sys_business_unit', label: 'Unit' } : text('Unit'),
  },
});

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`[ADR-0172] as a server binds it · ${database.id}`, { timeout: 60_000 }, () => {
    let t: UnitDatabase;
    let started: StartedPlugin | undefined;
    let declared = false;
    afterEach(async () => {
      vi.restoreAllMocks();
      await started?.plugin.destroy();
      started = undefined;
      await t?.close();
    });

    /** Two units of two people each, over servers that do not serve such a rule yet. */
    const found = async ({ declares = false } = {}) => {
      t = await bootUnitDatabase(database, { unitRows: false, recordHooks: true, declared: declares ? [AS_READ] : undefined });
      declared = declares;
      await keepRuleVersions(t.one);
      await served(t.one);
      await t.create(ORGANIZATIONS.name, { id: ORG, name: ORG });
      await t.unit(2, EAST);
      await t.unit(2, SOUTH);
    };
    const start = async (options: PluginStartOptions = {}, server: UnitServer = t.one) => {
      await served(server);
      if (declared) server.ql.registry.registerItem('sharing_rule', DECLARATION, 'name', 'com.example.app');
      started = await startPlugin(server, options);
    };
    const by = (server: UnitServer = t.one) => ({
      insert: (id: string, unit: string | null, object = DEAL) => server.ql.insert(
        object, { id, stage: 'open', owner_id: 'u_owner', organization_id: ORG, unit_id: unit } as never, { context: IN_ORG } as never),
      update: (id: string, data: Record<string, unknown>, object = DEAL) => server.ql.update(object, { id, ...data }, { context: SYSTEM } as never),
      rule: (data: Record<string, unknown>, id = RULE) => server.ql.update('sys_sharing_rule', { id, ...data }, { context: SYSTEM } as never),
    });
    const shared = async (rule = RULE) => (await t.rowsOf(rule)).map((row) => `${row.record_id} ${row.recipient_type} ${row.recipient_id}`);
    const row = (id: string, unit: string, word = 'business_unit') => `${id} ${word} ${unit}`;
    const passOf = async (rule = RULE) => (await t.read('sys_sharing_rule_pass', { rule }))[0];
    const upkeep = () => (started!.plugin as unknown as { unitRowUpkeep: UnitRowUpkeep }).unitRowUpkeep;

    it('serves a rule an administrator stores: the save settles the row, a move moves it, an empty field shares with nobody', async () => {
      await found();
      await start();
      await by().insert('before', EAST);
      await t.one.ql.insert('sys_sharing_rule', {
        id: RULE, organization_id: ORG, name: 'by_field', label: 'By field', object_name: DEAL, criteria_json: '{"stage":"open"}',
        ...BY_FIELD, access_level: 'read', active: true, managed_by: 'admin', customized: false,
      } as never, { context: { userId: 'u_admin', organizationId: ORG, tenantId: ORG, positions: [], permissions: [] } } as never);
      await vi.waitFor(async () => { expect(await shared()).toEqual([row('before', EAST)]); }, 10_000);
      await by().insert('after', SOUTH);
      expect(await shared()).toEqual([row('after', SOUTH), row('before', EAST)]);
      await by().update('after', { unit_id: EAST });
      await by().update('before', { unit_id: null });
      expect(await shared()).toEqual([row('after', EAST)]);
      const reads = async (userId: string) => ((await t.one.ql.find(DEAL, { fields: ['id'] }, {
        context: { userId, tenantId: ORG, organizationId: ORG, positions: [], permissions: [] },
      } as never)) as Array<{ id: string }>).map(({ id }) => id);
      expect(await reads(`${EAST}_u0`)).toEqual(['after']);
      expect(await reads(`${SOUTH}_u0`)).toEqual([]);
    });

    it('1,923 records imported in one write are read by a person in a unit below, until that person or that unit leaves', async () => {
      await found();
      await t.unitFieldRule({ recipient_expand_as: 'unit_and_subordinates' });
      // The branch the records name, a team below it, and a branch beside it.
      await t.unit(1, 'bu_team');
      await t.one.driver.update('sys_business_unit', 'bu_team', { parent_business_unit_id: EAST });
      await start();
      const COUNT = 1_923;
      await t.one.ql.insert(DEAL, Array.from({ length: COUNT }, (_, i) => ({
        id: `p${String(i).padStart(5, '0')}`, stage: 'open', owner_id: 'u_import', organization_id: ORG, unit_id: EAST,
      })) as never, { context: IN_ORG } as never);
      const rows = await t.rowsOf();
      expect(rows).toHaveLength(COUNT);
      expect(new Set(rows.map((each) => `${each.recipient_type} ${each.recipient_id}`))).toEqual(new Set([`unit_and_subordinates ${EAST}`]));

      const person = 'bu_team_u0';
      const reads = async (userId = person) => (await t.one.ql.find(DEAL, { fields: ['id'] }, {
        context: { userId, tenantId: ORG, organizationId: ORG, positions: [], permissions: [] },
      } as never) as unknown[]).length;
      expect([await reads(), await reads(`${SOUTH}_u0`)]).toEqual([COUNT, 0]);
      const [membership] = await t.read('sys_business_unit_member', { user_id: person });
      await t.one.ql.delete('sys_business_unit_member', { where: { id: membership!.id }, context: SYSTEM } as never);
      expect(await reads()).toBe(0);
      const { user_id, business_unit_id, organization_id } = membership!;
      await t.one.ql.insert('sys_business_unit_member', { user_id, business_unit_id, organization_id } as never, { context: IN_ORG } as never);
      expect(await reads()).toBe(COUNT);
      await t.one.ql.update('sys_business_unit', { id: 'bu_team', parent_business_unit_id: SOUTH }, { context: SYSTEM } as never);
      expect(await reads()).toBe(0);
      // No grant was written for any of it, and no record.
      expect(await t.rowsOf()).toEqual(rows);
      const records = await t.read(DEAL);
      expect(records.filter((record) => record.unit_id !== EAST)).toEqual([]);
    }, 60_000);

    describe('a unit that the data of the update did not name', () => {
      const moves = async (ctx: any) => { if (ctx.input.data.stage === 'moved') ctx.input.data.unit_id = SOUTH; };
      const one = async () => {
        await found();
        await t.unitFieldRule({ criteria_json: '{"owner_id":"u_owner"}' });
        await start();
        await by().insert('d1', EAST);
        expect(await shared()).toEqual([row('d1', EAST)]);
      };

      it('is served from a hook declared in metadata', async () => {
        await one();
        bindHooksToEngine(t.one.ql, [{ name: 'moves', object: DEAL, events: ['beforeUpdate'], handler: moves }] as never, { packageId: 'app', logger: QUIET } as never);
        await by().update('d1', { stage: 'moved' });
        expect(await shared()).toEqual([row('d1', SOUTH)]);
      });

      it('is refused from a hook registered in code, with nothing written', async () => {
        await one();
        t.one.ql.registerHook('beforeUpdate', moves, { object: DEAL, packageId: 'app' });
        await expect(by().update('d1', { stage: 'moved' })).rejects.toMatchObject({ code: 'ERR_TRANSACTION_UNSUPPORTED' });
        expect((await t.read(DEAL, { id: 'd1' }))[0]).toMatchObject({ stage: 'open', unit_id: EAST });
        expect(await shared()).toEqual([row('d1', EAST)]);
      });

      it('and a move to another organization leaves no row for the old one', async () => {
        await one();
        await by().update('d1', { organization_id: ORG_B });
        expect(await shared()).toEqual([]);
      });
    });

    describe('a write of the rule that fails inside its caller’s transaction', () => {
      const WRITES: Record<string, Record<string, unknown>> = {
        'switched off': { active: false },
        'given another field': { recipient_id: 'second_unit_id' },
        'given another reach': { recipient_expand_as: 'unit_and_subordinates' },
        'given another condition': { criteria_json: '{"stage":"won"}' },
      };
      /** The caller goes on after the refusal, and commits. */
      const refusedAndCommitted = async (object: string, write: () => Promise<unknown>) => {
        t.one.ql.registerHook('afterUpdate', async () => { throw new Error('refused by a hook'); }, { object, packageId: 'app', priority: 900 });
        await t.one.ql.transaction(async () => {
          await expect(write()).rejects.toThrow('refused by a hook');
          await t.one.ql.update('sys_business_unit', { id: SOUTH, name: 'renamed' }, { context: SYSTEM } as never);
        }, SYSTEM as never);
        expect((await t.read('sys_business_unit', { id: SOUTH }))[0]).toMatchObject({ name: 'renamed' });
      };

      it.each(Object.keys(WRITES))('%s: leaves the rule, its rows and its pass as they were', async (what) => {
        await found();
        await t.unitFieldRule();
        await start();
        await by().insert('d1', EAST);
        const before = [(await t.read('sys_sharing_rule', { id: RULE }))[0], await t.rowsOf(), await passOf()];
        await refusedAndCommitted('sys_sharing_rule', () => by().rule(WRITES[what]!));
        expect([(await t.read('sys_sharing_rule', { id: RULE }))[0], await t.rowsOf(), await passOf()]).toEqual(before);
      });

      it('the switch of a declared one, likewise', async () => {
        await found({ declares: true });
        await start();
        await started!.listening();
        await by().insert('d1', EAST);
        const activation = { id: 'ma_1', metadata_type: 'sharing_rule', name: DECLARED, active: true };
        await t.create('sys_metadata_activation', activation);
        const before = [await t.rowsOf(DECLARED), await passOf(DECLARED)];
        expect(before[0]).toHaveLength(1);
        await refusedAndCommitted('sys_metadata_activation', () => t.one.ql.update('sys_metadata_activation', { id: 'ma_1', active: false }, { context: SYSTEM } as never));
        expect([await t.rowsOf(DECLARED), await passOf(DECLARED)]).toEqual(before);
        expect((await t.read('sys_metadata_activation', { id: 'ma_1' }))[0]!.active).toBeTruthy();
      });
    });

    describe('beside a server of an earlier release', () => {
      it.each([['stored', RULE], ['declared', DECLARED]])('the next start gives each record exactly the rows of the %s rule', async (what, rule) => {
        await found({ declares: what === 'declared' });
        if (what === 'stored') await t.unitFieldRule();
        const old = await t.boot();
        await start();
        await started!.listening();
        for (const id of ['d1', 'd2', 'd3', 'd4']) await by().insert(id, EAST);
        expect(await shared(rule)).toHaveLength(4);
        // Nothing there puts a row in place; what this release had is taken away or left as it was.
        await by(old).insert('d5', SOUTH);
        await by(old).update('d1', { unit_id: SOUTH });
        await by(old).update('d2', { stage: 'won' });
        await by(old).update('d3', { owner_id: 'u_other' });
        await old.driver.update(DEAL, 'd4', { unit_id: null });
        await started!.plugin.destroy();

        await start({}, await t.boot());
        await started!.listening();
        expect(await shared(rule)).toEqual([row('d1', SOUTH), row('d3', EAST), row('d5', SOUTH)]);
      });

      it.each<[string, (old: UnitServer) => Promise<unknown>, string[]]>([
        ['switched off', (old) => by(old).rule({ active: false }), []],
        ['changed', (old) => by(old).rule({ criteria_json: '{"stage":"won"}' }), []],
        ['changed and changed back', async (old) => {
          await by(old).rule({ criteria_json: '{"stage":"won"}' });
          await by(old).rule({ criteria_json: '{"stage":"open"}' });
        }, [row('d1', SOUTH), row('d2', EAST)]],
        ['deleted while a pass is owed', async (old) => {
          await old.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: SYSTEM } as never);
          await old.driver.updateMany('sys_sharing_rule_pass', { where: { rule: RULE } } as never, { owed: true, pass: null, version: null, finished_at: null });
        }, []],
        ['deleted', (old) => old.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: SYSTEM } as never), []],
      ])('a rule %s there while an update is open here leaves, once the upkeep has looked, no row the rule does not give', async (_what, change, left) => {
        await found();
        await t.unitFieldRule();
        const jobs = new Map<string, () => Promise<unknown>>();
        const job = { schedule: async (name: string, _when: unknown, run: () => Promise<unknown>) => { jobs.set(name, run); }, cancel: async () => {} };
        const old = await t.boot();
        await start({ services: { job } });
        await started!.listening();
        await by().insert('d1', EAST);
        await by().insert('d2', EAST);
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        let inside!: () => void;
        const reached = new Promise<void>((resolve) => { inside = resolve; });
        const update = t.one.ql.transaction(async () => {
          await by().update('d1', { unit_id: SOUTH });
          inside();
          await held;
        }, SYSTEM as never);
        await reached;
        // On SQLite the open update holds the file, so the other server is told to come again until it has ended.
        const changed = t.sent(() => change(old));
        if (database.id === 'sqlite') release();
        else await Promise.race([changed, new Promise((resolve) => { setTimeout(resolve, 300); })]);
        release();
        await Promise.all([update, changed]);
        // Two looks, as far apart as they are in a server: a pass that has come no further in between is run by nobody.
        await jobs.get(UNIT_ROW_UPKEEP_JOB_NAME)!();
        const pass = await passOf();
        if (pass?.finished_at) await t.one.driver.update('sys_sharing_rule_pass', pass.id, { finished_at: new Date(Date.now() - 2 * UNIT_ROW_UPKEEP_INTERVAL_MS).toISOString() });
        await jobs.get(UNIT_ROW_UPKEEP_JOB_NAME)!();
        expect(await shared()).toEqual(left);
      });
    });

    describe('where grants are stored for each person', () => {
      it('such a rule is refused in one sentence, a stored one loses its rows, and none is put in their place', async () => {
        await found();
        await t.unitFieldRule();
        await by().insert('d1', EAST);
        await t.create('sys_record_share', {
          id: 'shr_left', grant_key: 'left', object_name: DEAL, record_id: 'd1', recipient_type: 'business_unit', recipient_id: EAST,
          access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
        });
        storingPersonRows(t.one.driver);
        await start();
        expect(await t.rowsOf()).toEqual([]);
        await by().insert('d2', EAST);
        await by().update('d1', { unit_id: SOUTH });
        expect(await t.rowsOf()).toEqual([]);
        expect(started!.said('error').filter((message) => message.includes('which this server does not serve'))).toHaveLength(1);
        const context = { userId: 'u_admin', organizationId: ORG, tenantId: ORG, positions: [], permissions: [] };
        const another = {
          id: 'srule_new', organization_id: ORG, name: 'new', label: 'New', object_name: DEAL, criteria_json: '{"stage":"open"}',
          ...BY_FIELD, access_level: 'read', active: true,
        };
        const refusal = {
          code: 'VALIDATION_FAILED',
          message: expect.stringMatching(/one grant row per business unit, and this deployment stores one row per person, because .+\. Name the business unit on the rule itself/),
        };
        await expect(t.one.ql.insert('sys_sharing_rule', another as never, { context } as never)).rejects.toMatchObject(refusal);
        await expect(t.one.ql.update('sys_sharing_rule', { id: RULE, recipient_expand_as: 'unit_and_subordinates' } as never, { context } as never)).rejects.toMatchObject(refusal);
      });
    });

    it('an object that the seeds of the start register is served like any other', async () => {
      await found();
      await t.unitFieldRule({ object_name: LATE });
      await start({ seeds: async () => {
        t.one.ql.registerObject(late(true) as never);
        await t.one.ql.syncObjectSchema(LATE);
      } });
      await by().insert('d1', EAST, LATE);
      expect(await shared()).toEqual([row('d1', EAST)]);
    });

    describe('an object that changes while the server runs', () => {
      /** Starts the server with an object whose field names no unit yet, and a rule stored for it all the same. */
      const running = async () => {
        await found();
        await t.unitFieldRule({ object_name: LATE });
        t.one.ql.registerObject(late(false) as never);
        await t.one.ql.syncObjectSchema(LATE);
        let heard: ((event: Record<string, unknown>) => void) | undefined;
        const stopped = vi.fn();
        await start({ services: { protocol: { onMetadataMutation: (listener: typeof heard) => { heard = listener; return stopped; } } } });
        await started!.listening();
        await by().insert('d1', EAST, LATE);
        expect(await shared()).toEqual([]);
        return { tell: (event: Record<string, unknown>) => heard!(event), stopped };
      };
      const settled = async (rows: string[]) => vi.waitFor(async () => { expect(await shared()).toEqual(rows); }, 15_000);

      it.each(['a saved item', 'a reload'])('and gains the field: %s has the saves that follow settle their rows, and the pass gives the earlier ones theirs', async (signal) => {
        const { tell } = await running();
        t.one.ql.registerObject(late(true) as never);
        if (signal === 'a saved item') tell({ type: 'object', name: LATE, state: 'active' });
        else await started!.trigger('metadata:reloaded');
        await settled([row('d1', EAST)]);
        await upkeep().idle();
        await by().insert('d2', SOUTH, LATE);
        expect(await shared()).toEqual([row('d1', EAST), row('d2', SOUTH)]);
        // And loses it again.
        t.one.ql.registerObject(late(false) as never);
        if (signal === 'a saved item') tell({ type: 'object', name: LATE, state: 'active' });
        else await started!.trigger('metadata:reloaded');
        await settled([]);
      });

      it('a draft, an item of another type and a change of nothing that counts leave the hooks as they are', async () => {
        const { tell, stopped } = await running();
        const unbound = vi.spyOn(t.one.ql, 'unregisterHooksByPackage');
        t.one.ql.registerObject({ ...late(false), label: 'Renamed' } as never);
        for (const event of [
          { type: 'object', name: LATE, state: 'draft' }, { type: 'view', name: 'any', state: 'active' }, { type: 'object', name: LATE, state: 'active' },
        ]) tell(event);
        await started!.trigger('metadata:reloaded');
        expect(unbound.mock.calls.filter(([id]) => id === RECORD_UNIT_HOOK_PACKAGE)).toEqual([]);
        await started!.plugin.destroy();
        expect(stopped).toHaveBeenCalledTimes(1);
      });
    });
  });
}
