// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46524] What the rules of an object cost a save, and that each still answers
 * for itself: the rules and the holders of the declared names are one read, and
 * the grants all rules hold on the record are one more.
 *
 * Over the real engine and the SQL driver with the plugin's own hooks
 * (`__tests__/rule-pass.testkit.ts`), every save inside one inbound request.
 * SQLite always runs; PostgreSQL and MySQL need `OS_TEST_POSTGRES_URL` and
 * `OS_TEST_MYSQL_URL` and are named skips without them.
 */

import { createHash } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { withRequestGrantRows } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  bootServer, DEAL, freshModules, ORG, ORG_B, POSITION, SYSTEM, type Server, type SharingModules,
} from './__tests__/rule-pass.testkit.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import { RECORD_COMPANY_FIELD } from './position-company-holders.js';

const PG = process.env.OS_TEST_POSTGRES_URL;
const MYSQL = process.env.OS_TEST_MYSQL_URL;
/** This file's own schema on the shared live servers. */
const SCHEMA = `os_lv_${createHash('sha256').update(String(expect.getState().testPath)).digest('hex').slice(0, 24)}`;

async function configFor(dialect: string): Promise<Record<string, unknown>> {
  if (dialect === 'sqlite') return { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true };
  const pg = dialect === 'postgres';
  const admin = new SqlDriver({ client: pg ? 'pg' : 'mysql2', connection: pg ? PG : MYSQL } as never);
  await admin.execute(pg ? `drop schema if exists "${SCHEMA}" cascade` : `drop database if exists \`${SCHEMA}\``);
  await admin.execute(pg ? `create schema "${SCHEMA}"` : `create database \`${SCHEMA}\``);
  await admin.disconnect();
  if (pg) return { client: 'pg', connection: PG, searchPath: [SCHEMA], pool: { min: 0, max: 8 } };
  const url = new URL(MYSQL!);
  url.pathname = `/${SCHEMA}`;
  return { client: 'mysql2', connection: url.toString(), pool: { min: 0, max: 8 } };
}

const declaredRule = (name: string, over: Partial<DeclaredSharingRule> = {}): DeclaredSharingRule => ({
  name, label: name, description: null, object: DEAL, criteria: { stage: 'open' },
  recipientType: 'user', recipientId: 'dora', accessLevel: 'read', active: true, ...over,
} as DeclaredSharingRule);

let modules: SharingModules;
let server: Server | undefined;
beforeAll(async () => { modules = await freshModules(); });
afterEach(async () => { await server?.drained(); await server?.driver.disconnect?.(); server = undefined; });

const at = (organization: string) => ({ isSystem: true, tenantId: organization, positions: [], permissions: [] });
const insert = (object: string, row: Record<string, unknown>, organization = ORG) =>
  server!.ql.insert(object, { organization_id: organization, ...row }, { context: at(organization) } as never);
const update = (object: string, row: Record<string, unknown>, organization = ORG) =>
  server!.ql.update(object, row, { context: at(organization) } as never);
const rule = (id: string, over: Record<string, unknown> = {}, organization = ORG) => insert('sys_sharing_rule', {
  id, name: id, label: id, object_name: DEAL, criteria_json: '{"stage":"open"}',
  recipient_type: 'user', recipient_id: 'sam', access_level: 'read', active: true, ...over,
}, organization);
const grantRow = (over: Record<string, unknown>) => server!.driver.create('sys_record_share', {
  object_name: DEAL, record_id: 'd1', recipient_type: 'user', access_level: 'read', source: 'rule', organization_id: ORG, ...over,
});
/** The grants on `record`, as `rule:person`. */
async function grants(record = 'd1'): Promise<string[]> {
  const rows = await server!.driver.find('sys_record_share', { where: { record_id: record } } as never) as any[];
  return rows.map((row) => `${row.source_id}:${row.recipient_id}`).sort();
}
const boot = async (dialect: string, declared: DeclaredSharingRule[] = [], organizations = [ORG]) => {
  server = await bootServer(await configFor(dialect), modules, { declared, organizations });
  return server;
};
const request = <T>(body: () => Promise<T>) => withRequestGrantRows(body);

describe.each([['sqlite', true], ['postgres', !!PG], ['mysql', !!MYSQL]] as const)('the rules of one record: %s', (dialect, runs) => {
  describe.skipIf(!runs)('live', { timeout: 60_000 }, () => {
    it('cost a save one read of the rules and one of the grants, however many rules there are', async () => {
      const { reads } = await boot(dialect, [declaredRule('d_one'), declaredRule('d_two', { recipientId: 'dan' })]);
      for (const id of ['r_one', 'r_two', 'r_three']) await rule(id);
      await insert(DEAL, { id: 'd1', stage: 'open' });
      const standing = ['d_one:dora', 'd_two:dan', 'r_one:sam', 'r_three:sam', 'r_two:sam'];
      expect(await grants()).toEqual(standing);
      reads.length = 0;
      await request(() => update(DEAL, { id: 'd1', owner_id: 'olga' }));
      expect(reads.filter((read) => read === 'find sys_sharing_rule')).toHaveLength(1);
      expect(reads.filter((read) => read === 'find sys_record_share')).toHaveLength(1);
      expect(await grants()).toEqual(standing);
      await request(() => update(DEAL, { id: 'd1', stage: 'closed' }));
      expect(await grants()).toEqual([]);
    });

    it('a declared name held by a rule of another object, or in one organization: the declaration steps back there alone, and the holder shares nothing here', async () => {
      await boot(dialect, [declaredRule('d_one'), declaredRule('d_two', { recipientId: 'dan' })], [ORG, ORG_B]);
      await rule('held', { name: 'd_one', object_name: 'sys_queue', recipient_id: 'elsewhere' });
      await rule('own', { name: 'd_two', recipient_id: 'olga' }, ORG_B);
      await insert(DEAL, { id: 'd1', stage: 'open' });
      await insert(DEAL, { id: 'd2', stage: 'open' }, ORG_B);
      const rules = await server!.rules.listEveryRule({ object: DEAL }, { isSystem: true } as never);
      expect(rules.map((one) => `${one.id}:${one.organization_id}`).sort()).toEqual(['d_one:org_b', 'd_two:org_a', 'own:org_b']);
      // A caller in one organization is answered that organization's alone.
      const own = await server!.rules.listEveryRule({ object: DEAL }, { isSystem: true, tenantId: ORG } as never);
      expect(own.map((one) => `${one.id}:${one.organization_id}`)).toEqual(['d_two:org_a']);
      expect(await grants('d1')).toEqual(['d_two:dan']);
      expect(await grants('d2')).toEqual(['d_one:dora', 'own:olga']);
    });

    it('a rule withdraws its own grants only: another rule\'s, another organization\'s and another record\'s stay', async () => {
      await boot(dialect, [declaredRule('d_one')]);
      await rule('r_one');
      await rule('r_off', { active: false });
      await insert(DEAL, { id: 'd1', stage: 'open' });
      await grantRow({ id: 's1', source_id: 'd_one', recipient_id: 'stale' });
      await grantRow({ id: 's2', source_id: 'r_off', recipient_id: 'stale' });
      await grantRow({ id: 's3', source_id: 'd_one', recipient_id: 'foreign', organization_id: ORG_B });
      await grantRow({ id: 's4', source_id: 'unlisted', recipient_id: 'kept' });
      await grantRow({ id: 's5', source_id: 'r_one', recipient_id: 'kept', record_id: 'd9' });
      await grantRow({ id: 's6', source_id: 'r_one', recipient_id: 'by_hand', source: 'manual' });
      await request(() => update(DEAL, { id: 'd1', owner_id: 'olga' }));
      expect(await grants()).toEqual(['d_one:dora', 'd_one:foreign', 'r_one:by_hand', 'r_one:sam', 'unlisted:kept']);
      expect(await grants('d9')).toEqual(['r_one:kept']);
    });

    it('a grant that lands while an earlier rule writes is seen by the later one', async () => {
      const { atFirstGrant } = await boot(dialect);
      await insert(DEAL, { id: 'd1', stage: 'open' });
      await rule('a_first');
      await rule('b_second', { active: false });
      await server!.drained();
      for (const row of await server!.driver.find('sys_record_share', { where: {} } as never) as any[]) await server!.driver.delete('sys_record_share', row.id);
      atFirstGrant(() => grantRow({ id: 'late', source_id: 'b_second', recipient_id: 'stale' }));
      await request(() => update(DEAL, { id: 'd1', owner_id: 'olga' }));
      expect(await grants()).toEqual(['a_first:sam']);
    });

    it('where the one read of the grants fails, each rule reads its own, and one that cannot leaves only its grants', async () => {
      const { faults, log } = await boot(dialect);
      for (const id of ['r_one', 'r_two']) await rule(id);
      await insert(DEAL, { id: 'd1', stage: 'open' });
      faults.read = (object, options) => object === 'sys_record_share' && (!options.includes('"source_id":"') || options.includes('"source_id":"r_one"'));
      await request(() => update(DEAL, { id: 'd1', stage: 'closed' }));
      faults.read = undefined;
      expect(await grants()).toEqual(['r_one:sam']);
      expect(log.filter((line) => line.message.includes('record reconcile failed for rule')).map((line) => JSON.parse(line.meta).rule)).toEqual(['r_one']);
    });

    describe('one position, one rule within the record\'s company and one without', () => {
      const unit = (id: string, kind: string, parent: string | null) =>
        insert('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, active: true });
      const post = (user: string, where: string) =>
        insert('sys_user_position', { id: `p_${user}`, user_id: user, position: POSITION, business_unit_id: where });
      /** Whom the two rules share the deal with: `[within, everywhere]`. */
      const people = async () => {
        const all = await grants();
        return ['within', 'wide'].map((id) => all.filter((grant) => grant.startsWith(`${id}:`)).map((grant) => grant.split(':')[1]).join(' '));
      };
      const world = async (second: string) => {
        await boot(dialect);
        await unit('grp', 'division', null);
        await unit('co_a', 'company', 'grp');
        await unit('a_sales', 'department', 'co_a');
        await unit('co_b', second, 'grp');
        await post('anna', 'a_sales');
        await post('bill', 'co_b');
        const position = { recipient_type: 'position', recipient_id: POSITION };
        await rule('within', { ...position, within_record_company: true });
        await rule('wide', position);
        await insert(DEAL, { id: 'd1', stage: 'open', [RECORD_COMPANY_FIELD]: 'co_a' });
        await server!.drained();
      };

      it('only the first is held to the company, and follows it, the posts and the units inside one request', async () => {
        await world('company');
        expect(await people()).toEqual(['anna', 'anna bill']);
        await request(async () => {
          await update(DEAL, { id: 'd1', [RECORD_COMPANY_FIELD]: 'co_b' });
          expect(await people(), 'the record moved').toEqual(['bill', 'anna bill']);
          await post('cleo', 'co_b');
          await server!.drained();
          await update(DEAL, { id: 'd1', owner_id: 'olga' });
          expect(await people(), 'a post was given').toEqual(['bill cleo', 'anna bill cleo']);
          await server!.ql.delete('sys_user_position', { where: { id: 'p_bill' }, context: at(ORG) } as never);
          await update(DEAL, { id: 'd1', owner_id: 'omar' });
          expect(await people(), 'a post was taken').toEqual(['cleo', 'anna cleo']);
          await update('sys_business_unit', { id: 'a_sales', parent_business_unit_id: 'co_b' });
          await server!.drained();
          await update(DEAL, { id: 'd1', owner_id: 'olga' });
          expect(await people(), 'a unit moved').toEqual(['anna cleo', 'anna cleo']);
        });
      });

      it('with one company the option has no effect, until the request adds the second', async () => {
        await world('division');
        expect(await people()).toEqual(['anna bill', 'anna bill']);
        await request(async () => {
          await update(DEAL, { id: 'd1', owner_id: 'olga' });
          expect(await people()).toEqual(['anna bill', 'anna bill']);
          await update('sys_business_unit', { id: 'co_b', kind: 'company' });
          await update(DEAL, { id: 'd1', owner_id: 'omar' });
          expect(await people()).toEqual(['anna', 'anna bill']);
        });
      });

      it('a rule saved in the request decides the next save, and the save itself reads the stored one', async () => {
        await world('company');
        const define = (over: Record<string, unknown>) => server!.rules.defineRule({
          name: 'wide', label: 'wide', object: DEAL, criteria: { stage: 'open' },
          recipientType: 'position', recipientId: POSITION, accessLevel: 'read', ...over,
        } as never, at(ORG) as never);
        await request(async () => {
          await update(DEAL, { id: 'd1', owner_id: 'olga' });
          expect((await define({ recipientType: 'user', recipientId: 'zoe' })).id).toBe('wide');
          await update(DEAL, { id: 'd1', owner_id: 'omar' });
          expect(await people()).toEqual(['anna', 'zoe']);
        });
        expect(await server!.ql.find('sys_sharing_rule', { where: { name: 'wide' }, context: SYSTEM } as never)).toHaveLength(1);
      });
    });
  });
});
