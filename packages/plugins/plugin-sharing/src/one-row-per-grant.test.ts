// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One grant is one `sys_record_share` row, and revoking it ends the access.
 *
 * A grant is one object, record, recipient and source, plus the rule for a rule
 * grant. Real `ObjectQL`, real `SqlDriver`, the shipped object. The SQLite cell
 * always runs; the PostgreSQL cell is the one where two connections write at
 * once, and where a refused statement ends the transaction it ran in. It runs
 * where `OS_TEST_POSTGRES_URL` is set, in CI in the `Temporal Conformance (live
 * PG + MySQL)` job, and is a named skip otherwise.
 */

import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { SysRecordShare } from './objects/sys-record-share.object.js';
import { SysSharingRule } from './objects/sys-sharing-rule.object.js';
import { mergeRepeatedManualGrants } from './repeated-manual-grants.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { SharingService } from './sharing-service.js';

const DEAL = 'grant_row_deal';
const SYSTEM = { isSystem: true, positions: [], permissions: [] } as never;
const ORG = 'org_a';
const IN_ORG = { isSystem: true, tenantId: ORG, positions: [], permissions: [] } as never;
const OWNER = { userId: 'u_owner', tenantId: ORG, positions: [], permissions: [] } as never;
const DEAL_OBJECT = {
  name: DEAL, label: 'Deal', sharingModel: 'private',
  fields: {
    stage: { type: 'text', label: 'Stage' },
    owner_id: { type: 'text', label: 'Owner' },
  },
};

const PG = process.env.OS_TEST_POSTGRES_URL;
/** This file's own schema on the shared live server. */
const SCHEMA = `os_lv_${createHash('sha256').update(String(expect.getState().testPath)).digest('hex').slice(0, 24)}`;

type Row = Record<string, unknown> & { id: string };

const open: SqlDriver[] = [];
afterEach(async () => {
  while (open.length) await open.pop()?.disconnect?.();
});

async function boot(live: boolean) {
  if (live) {
    const admin = new SqlDriver({ client: 'pg', connection: PG } as never);
    await admin.execute(`drop schema if exists "${SCHEMA}" cascade`);
    await admin.execute(`create schema "${SCHEMA}"`);
    await admin.disconnect();
  }
  const driver = new SqlDriver((live
    ? { client: 'pg', connection: PG, searchPath: [SCHEMA], pool: { min: 0, max: 8 } }
    : { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never);
  open.push(driver);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  for (const object of [DEAL_OBJECT, SysRecordShare, SysSharingRule]) {
    ql.registerObject(object as never);
    await ql.syncObjectSchema(object.name);
  }
  for (const id of ['d1', 'd2']) await ql.insert(DEAL, { id, stage: 'won', owner_id: 'u_owner', organization_id: ORG }, { context: SYSTEM });
  const sharing = new SharingService({ engine: ql as never });
  const rules = new SharingRuleService({ engine: ql as never, sharing });
  const rows = async (where: Record<string, unknown> = {}): Promise<Row[]> =>
    (await ql.find('sys_record_share', { where, orderBy: [{ field: 'id', order: 'asc' }], context: SYSTEM } as never)) as Row[];
  /** A row as an earlier version stored it: with no key. */
  const store = (id: string, over: Record<string, unknown> = {}) => ql.insert('sys_record_share', {
    id, organization_id: ORG, object_name: DEAL, record_id: 'd1', recipient_type: 'user', recipient_id: 'u_bob',
    access_level: 'read', source: 'manual', ...over,
  }, { context: SYSTEM });
  const share = (recipientId = 'u_bob', accessLevel = 'read', recordId = 'd1') =>
    sharing.grant({ object: DEAL, recordId, recipientId, accessLevel } as never, OWNER);
  const ruleGrant = (sourceId: string, accessLevel = 'read') => sharing.grant({
    object: DEAL, recordId: 'd1', recipientId: 'u_bob', accessLevel, source: 'rule', sourceId,
  } as never, SYSTEM);
  const mayEdit = (userId: string) => sharing.canEdit(DEAL, 'd1', { userId, positions: [], permissions: [] } as never);
  return { driver, ql, sharing, rules, rows, store, share, ruleGrant, mayEdit };
}

const deferred = () => {
  let resolve!: () => void;
  return { promise: new Promise<void>((r) => { resolve = r; }), resolve };
};

for (const live of [false, true]) {
  describe.skipIf(live && !PG)(`one row per grant: ${live ? 'live postgres' : 'sqlite'}`, { timeout: 60_000 }, () => {
    it('grants made at once are one row, and every caller is told its id', async () => {
      const t = await boot(live);
      const made = await Promise.all(Array.from({ length: 6 }, () => t.share('u_bob', 'edit')));
      const rows = await t.rows();
      expect(rows).toHaveLength(1);
      expect(new Set(made.map((m) => m.id))).toEqual(new Set([rows[0]!.id]));

      await t.sharing.revoke(rows[0]!.id, OWNER);
      expect(await t.rows()).toEqual([]);
      expect(await t.mayEdit('u_bob')).toBe(false);
      await t.share('u_bob', 'edit');
      expect(await t.mayEdit('u_bob')).toBe(true);
    });

    it('revoking a grant withdraws every row of it, and nothing else', async () => {
      const t = await boot(live);
      for (const id of ['a', 'b', 'c']) await t.store(id, { access_level: 'edit' });
      await t.store('other_person', { recipient_id: 'u_eve' });
      await t.store('other_record', { record_id: 'd2' });
      await t.store('by_rule', { source: 'rule', source_id: 'rule_1' });

      await t.sharing.revoke('b', OWNER, { object: DEAL, recordId: 'd1' });
      expect((await t.rows()).map((r) => r.id)).toEqual(['by_rule', 'other_person', 'other_record']);
      expect(await t.mayEdit('u_bob')).toBe(false);
    });

    it('a new level is the level of the whole grant', async () => {
      const t = await boot(live);
      await t.store('a', { access_level: 'read' });
      await t.store('b', { access_level: 'edit' });
      await t.share('u_bob', 'read');
      expect((await t.rows()).map((r) => r.access_level)).toEqual(['read']);
      expect(await t.mayEdit('u_bob')).toBe(false);
    });

    it("a person's grant and each rule's grant are separate rows", async () => {
      const t = await boot(live);
      const own = await t.share('u_bob', 'read');
      await t.ruleGrant('rule_1');
      await t.ruleGrant('rule_2', 'edit');
      await t.ruleGrant('rule_2', 'edit');
      expect(await t.rows({ source: 'rule' })).toHaveLength(2);
      await t.sharing.revoke(own.id, OWNER);
      expect((await t.rows()).map((r) => r.source_id).sort()).toEqual(['rule_1', 'rule_2']);
    });

    it('a rule pass ends every row of a grant the rule no longer makes', async () => {
      const t = await boot(live);
      const rule = await t.rules.defineRule({
        name: 'won_to_bob', label: 'Won', object: DEAL, criteria: { stage: 'won' },
        recipientType: 'user', recipientId: 'u_bob', accessLevel: 'edit',
      } as never, IN_ORG);
      await t.rules.evaluateRule(rule.id, IN_ORG);
      const again = (id: string) => t.store(id, { access_level: 'edit', source: 'rule', source_id: rule.id });
      const left = () => t.rows({ record_id: 'd1' });

      await again('r1');
      await t.ql.update(DEAL, { id: 'd1', stage: 'lost' }, { context: SYSTEM });
      await t.rules.evaluateAllForRecord(DEAL, 'd1', SYSTEM);
      expect(await left()).toEqual([]);

      await again('r2');
      await again('r3');
      await t.rules.evaluateRule(rule.id, IN_ORG);
      expect(await left()).toEqual([]);

      await again('r4');
      await again('r5');
      await t.rules.reconcileRuleForUser(rule, 'u_bob');
      expect(await left()).toEqual([]);
    });

    it('a declared rule\'s pass keeps one row of a grant it makes, and none of one it does not', async () => {
      const t = await boot(live);
      const rules = new SharingRuleService({
        engine: t.ql as never,
        sharing: t.sharing,
        declaredRules: {
          list: () => [{
            name: 'declared_won', label: 'Won', description: null, object: DEAL, criteria: { stage: 'won' },
            recipientType: 'user', recipientId: 'u_bob', accessLevel: 'read', active: true,
          }],
        },
      } as never);
      rules.setDeclaredRuleScopes([ORG, 'org_b']);
      for (const [id, record_id, access_level] of [['r1', 'd1', 'read'], ['r2', 'd1', 'read'], ['r3', 'd2', 'read'], ['r4', 'd2', 'edit']]) {
        await t.store(id, { record_id, access_level, source: 'rule', source_id: 'declared_won' });
      }
      await t.ql.update(DEAL, { id: 'd2', stage: 'lost' }, { context: SYSTEM });

      await rules.reconcileDeclaredRule('declared_won');
      expect(await t.rows()).toEqual([expect.objectContaining({ id: 'r1', record_id: 'd1', access_level: 'read' })]);
    });

    it('a pass inside a transaction goes on past a grant that landed outside its snapshot', async () => {
      const t = await boot(live);
      const rule = await t.rules.defineRule({
        name: 'won_to_bob', label: 'Won', object: DEAL, criteria: { stage: 'won' },
        recipientType: 'user', recipientId: 'u_bob', accessLevel: 'edit',
      } as never, IN_ORG);
      await t.store('stale', { record_id: 'd9', source: 'rule', source_id: rule.id });
      await t.ql.delete('sys_record_share', { where: { record_id: 'd1' }, multi: true, context: SYSTEM } as never);
      vi.spyOn(t.sharing, 'grant').mockRejectedValue(Object.assign(new Error('taken'), { code: 'DUPLICATE_RECORD', cause: { code: 'ER_DUP_ENTRY' } }));

      await expect(t.rules.evaluateRule(rule.id, IN_ORG)).rejects.toThrow('taken');
      // Withdrawals come first, so a grant that cannot be written keeps no stale one.
      expect(await t.rows({ id: 'stale' })).toEqual([]);
      await t.ql.transaction(async () => {
        expect(await t.rules.evaluateRule(rule.id, IN_ORG)).toMatchObject({ matchedRecords: 2, grantsCreated: 2 });
      }, SYSTEM);
    });

    it('rows with no key are not held apart by the unique index', async () => {
      const t = await boot(live);
      await t.store('a');
      await t.store('b');
      expect(await t.rows()).toHaveLength(2);
    });

    it('the key is on no row a read answers, and no caller writes it', async () => {
      const t = await boot(live);
      const made = await t.share();
      expect(made).not.toHaveProperty('grant_key');
      expect((await t.rows())[0]).not.toHaveProperty('grant_key');
      expect(await t.rows({ grant_key: null })).toEqual([]);
      const field = (SysRecordShare as unknown as { fields: Record<string, Record<string, unknown>> }).fields.grant_key!;
      expect(field).toMatchObject({ internal: true, readonly: true, hidden: true });
    });

    it('repeated rows of a person\'s grant become one at its widest level, with one line that names the records', async () => {
      const t = await boot(live);
      await t.store('a', { access_level: 'read' });
      await t.store('b', { access_level: 'edit' });
      await t.store('c', { access_level: 'edit' });
      await t.store('d', { record_id: 'd2' });
      await t.store('e', { record_id: 'd2' });
      await t.store('single', { recipient_id: 'u_eve' });
      await t.store('rule_a', { source: 'rule', source_id: 'rule_1' });
      await t.store('rule_b', { source: 'rule', source_id: 'rule_1' });
      const info = vi.fn();
      expect(await mergeRepeatedManualGrants(t.ql as never, { info })).toEqual({ grants: 2, removed: 3 });
      expect((await t.rows()).map((r) => [r.id, r.access_level])).toEqual([
        ['b', 'edit'], ['d', 'read'], ['rule_a', 'read'], ['rule_b', 'read'], ['single', 'read'],
      ]);
      expect(info).toHaveBeenCalledTimes(1);
      expect(info.mock.calls[0]![1]).toMatchObject({ records: [`${DEAL}/d1`, `${DEAL}/d2`] });

      expect(await mergeRepeatedManualGrants(t.ql as never, { info })).toEqual({ grants: 0, removed: 0 });
      expect(info).toHaveBeenCalledTimes(1);
    });

    it('a grant inside an open transaction leaves that transaction usable', async () => {
      const t = await boot(live);
      const inserted = deferred();
      const finish = deferred();
      // On PostgreSQL a second connection holds the same grant uncommitted. SQLite has one connection,
      // so there the first grant is committed before the transaction opens.
      const first = live
        ? t.ql.transaction(async () => {
            await t.share('u_bob', 'read');
            inserted.resolve();
            await finish.promise;
          }, SYSTEM)
        : t.share('u_bob', 'read').then(() => inserted.resolve());
      await inserted.promise;
      if (live) setTimeout(() => finish.resolve(), 400);
      await t.ql.transaction(async () => {
        await t.ql.update(DEAL, { id: 'd1', stage: 'before' }, { context: SYSTEM });
        await Promise.all([t.share('u_bob', 'edit'), t.share('u_eve', 'edit'), t.share('u_bob', 'edit')]);
        await t.ql.update(DEAL, { id: 'd2', stage: 'after' }, { context: SYSTEM });
      }, SYSTEM);
      await first;
      expect((await t.rows()).map((r) => [r.recipient_id, r.access_level]).sort()).toEqual([['u_bob', 'edit'], ['u_eve', 'edit']]);
      const deals = (await t.ql.find(DEAL, { orderBy: [{ field: 'id', order: 'asc' }], context: SYSTEM } as never)) as Row[];
      expect(deals.map((d) => d.stage)).toEqual(['before', 'after']);
    });

    it('a write that a grant sets off goes to its own datasource, inside a transaction as outside one', async () => {
      const t = await boot(live);
      const ledgerDriver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
      Object.defineProperty(ledgerDriver, 'name', { value: 'telemetry' });
      open.push(ledgerDriver);
      t.ql.registerDriver(ledgerDriver as never);
      await ledgerDriver.connect();
      for (const object of [
        {
          name: 'grant_row_ledger', label: 'Ledger', lifecycle: { class: 'audit', retention: { maxAge: '365d' } },
          fields: { note: { type: 'text', label: 'Note' } },
        },
        // Numbering takes a savepoint of its own, in the transaction the grant is written in.
        {
          name: 'grant_row_ticket', label: 'Ticket',
          fields: { note: { type: 'text', label: 'Note' }, no: { type: 'autonumber', label: 'No', autonumberFormat: 'T{0000}' } },
        },
      ]) {
        t.ql.registerObject(object as never);
        await t.ql.syncObjectSchema(object.name);
      }
      t.ql.registerHook('afterInsert', (async (ctx: { api: any; input: { data: Row } }) => {
        for (const object of ['grant_row_ledger', 'grant_row_ticket']) {
          await ctx.api.sudo().object(object).create({ note: ctx.input.data.recipient_id, organization_id: ORG });
        }
      }) as never, { object: 'sys_record_share' } as never);
      const notes = async (object: string) =>
        ((await t.ql.find(object, { context: SYSTEM } as never)) as Row[]).map((r) => r.note).sort();

      await t.share('u_bob');
      await t.ql.transaction(() => Promise.all([t.share('u_eve'), t.share('u_sam')]), SYSTEM);
      expect(await t.rows()).toHaveLength(3);
      expect(await notes('grant_row_ledger')).toEqual(['u_bob', 'u_eve', 'u_sam']);
      expect(await notes('grant_row_ticket')).toEqual(['u_bob', 'u_eve', 'u_sam']);
    });

    it('a rolled-back transaction takes its grant with it', async () => {
      const t = await boot(live);
      await expect(t.ql.transaction(async () => {
        await t.share();
        throw new Error('no');
      }, SYSTEM)).rejects.toThrow('no');
      expect(await t.rows()).toEqual([]);
      await t.share();
      expect(await t.rows()).toHaveLength(1);
    });
  });
}
