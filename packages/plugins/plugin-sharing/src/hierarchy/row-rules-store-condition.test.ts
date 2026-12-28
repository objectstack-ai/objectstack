// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The condition a rule asks the store with (`row-rules.ts`, `RowRule.where`),
// over a real SQLite driver: it may bring a row the rule refuses, and it drops
// none that the rule accepts. SQLite holds a datetime as text, so a row written
// past the driver, or by an old release, compares there by its spelling: an
// empty text for a date somebody cleared, a zone, a space for the `T`, a date
// alone. The rows go in through the driver's connection, as stored.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { SysBusinessUnit, SysBusinessUnitMember, SysOrganization } from '@objectstack/platform-objects/identity';
import { HierarchyScopeResolver } from './resolver.js';
import { MEMBERSHIP_WITHIN_DATES, POST_WITHIN_DATES, type RowRule } from './row-rules.js';

type Row = Record<string, unknown>;
interface Table { insert(rows: Row | Row[]): Promise<unknown>; del(): Promise<unknown>; select(...columns: string[]): Promise<Row[]> }

const [MEMBER, POST, UNIT] = ['sys_business_unit_member', 'sys_user_position', 'sys_business_unit'] as const;
const ORG = 'org_row_rules';
const NOW = Date.parse('2026-12-23T16:05:07.123Z');
const [HOUR, DAY] = [3_600_000, 86_400_000];
const iso = (ms: number) => new Date(ms).toISOString();

/** The columns of plugin-security's table that a post is read by; `driver-sql` stores the dates as text. */
const UserPosition = {
  name: POST, label: 'User Position', isSystem: true,
  fields: {
    id: { name: 'id', type: 'text', primaryKey: true },
    user_id: { name: 'user_id', type: 'text' },
    position: { name: 'position', type: 'text' },
    business_unit_id: { name: 'business_unit_id', type: 'text' },
    organization_id: { name: 'organization_id', type: 'text' },
    valid_from: { name: 'valid_from', type: 'datetime' },
    valid_until: { name: 'valid_until', type: 'datetime' },
  },
};

let driver: SqlDriver;
let engine: ObjectQL;
const table = (name: string) => (driver as unknown as { knex: (table: string) => Table }).knex(name);

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
  engine = new ObjectQL();
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.row-rules', name: 'row rules', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [SysOrganization, SysBusinessUnit, SysBusinessUnitMember, UserPosition],
  } as never);
  await engine.syncSchemas();
});
afterAll(async () => { await engine.destroy(); });
beforeEach(async () => { for (const name of [MEMBER, POST, UNIT]) await table(name).del(); });

describe('a date the store holds as empty text is open', () => {
  const owners = async (userId: string): Promise<string[]> =>
    (await new HierarchyScopeResolver(engine, { now: () => NOW, cache: false })
      .resolveOwnerIds({ userId, organizationId: null, posture: 'single' }, 'unit')).sort();

  it.each([['from', ['', null]], ['until', [null, '']], ['both', ['', '']]] as const)('in %s: the membership and the post give what they give, and the records are the unit\'s', async (_label, [from, until]) => {
    await table(UNIT).insert(['east', 'west'].map((id) => ({ id, name: id, organization_id: ORG })));
    await table(MEMBER).insert(['una', 'bo'].map((id) => (
      { id, user_id: id, business_unit_id: 'east', organization_id: ORG, effective_from: from, effective_to: until })));
    await table(MEMBER).insert({ id: 'wes', user_id: 'wes', business_unit_id: 'west', organization_id: ORG });
    await table(POST).insert({ id: 'pia', user_id: 'pia', position: 'lead', business_unit_id: 'east', organization_id: ORG, valid_from: from, valid_until: until });
    expect(await table(POST).select('valid_from', 'valid_until')).toEqual([{ valid_from: from, valid_until: until }]);

    expect(await owners('una')).toEqual(['bo', 'una']);
    expect(await owners('pia')).toEqual(['bo', 'pia', 'una']);
  });
});

/** The ways a store may hold a bound near `ms`. */
const SPELLINGS: ReadonlyArray<(ms: number) => unknown> = [
  () => null, () => '', () => 'cleared', () => 'infinity', () => '0000-00-00 00:00:00', () => '0044-03-15T00:00:00.000Z',
  iso, iso, iso,
  (ms) => iso(ms).replace(/\.\d+Z/, 'Z'), (ms) => iso(ms).slice(0, 10), (ms) => iso(ms).slice(0, 16),
  (ms) => iso(ms).replace('T', ' ').replace('Z', ''), (ms) => iso(ms).replace('Z', '+00:00'),
  (ms) => iso(ms + 14 * HOUR).replace('Z', '+14:00'), (ms) => iso(ms - 12 * HOUR).replace('Z', '-12:00'),
  (ms) => iso(ms - 12 * HOUR).replace('T', ' ').replace('Z', '-12:00'), (ms) => iso(ms).replace('T', ' ').slice(0, 16),
  (ms) => ms, () => '9999-12-31T23:59:59.999Z',
];

/** Numbers in [0, 1), the same ones each run (mulberry32). */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe.each<[string, RowRule]>([[MEMBER, MEMBERSHIP_WITHIN_DATES], [POST, POST_WITHIN_DATES]])('%s: the condition over what the store holds', (object, rule) => {
  const [from, until] = rule.fields as [string, string];
  const read = async (where: Row) =>
    (await engine.find(object, { where, fields: ['id', from, until], limit: 10_000, context: { isSystem: true } })) as Row[];
  const holding = (id: string, f: unknown, u: unknown) => ({ id, user_id: `u_${id}`, organization_id: ORG, [from]: f, [until]: u });

  // A date with a time and no zone is read in the zone of the host.
  afterEach(() => { vi.unstubAllEnvs(); });
  it.each([['UTC', 0], ['Etc/GMT+12', 720], ['Etc/GMT-14', -840]])('drops no row the rule accepts, on a host in %s', async (zone, offset) => {
    vi.stubEnv('TZ', zone);
    expect(new Date(NOW).getTimezoneOffset()).toBe(offset);
    const next = numbers(6266);
    // Mostly near now, where the spelling decides; the rest within three days.
    const bound = () => SPELLINGS[Math.floor(next() * SPELLINGS.length)]!(NOW + Math.round((next() - 0.5) * (next() < 0.7 ? 2 * HOUR : 6 * DAY)));
    const stored = Array.from({ length: 1500 }, (_, i) => holding(`r${i}`, bound(), bound()));
    for (let i = 0; i < stored.length; i += 50) await table(object).insert(stored.slice(i, i + 50));
    const rows = await read({ organization_id: ORG });
    expect(rows).toHaveLength(stored.length);

    const dropped: unknown[] = [];
    let accepted = 0;
    for (const at of [0, 1, -1, 1000, -1000, HOUR, -HOUR, 8 * HOUR, -8 * HOUR, DAY, -DAY, 3 * DAY].map((ms) => NOW + ms)) {
      const asked = new Set((await read({ organization_id: ORG, $and: rule.where(at) })).map((row) => row.id));
      for (const row of rows.filter((candidate) => rule.counts(candidate, at))) {
        accepted += 1;
        if (!asked.has(row.id)) dropped.push({ at: iso(at), row: stored.find(({ id }) => id === row.id) });
      }
    }
    expect(accepted).toBeGreaterThan(1000);
    expect(dropped).toEqual([]);
  });

  it('closes a `from` that is not written year first', async () => {
    await table(object).insert(holding('mail', new Date(NOW - DAY).toUTCString(), null));
    expect(await read({ organization_id: ORG, $and: rule.where(NOW) })).toEqual([]);
  });

  it('leaves out a row whose window is more than two days away', async () => {
    await table(object).insert([
      holding('over', null, iso(NOW - 2 * DAY - 1)), holding('ahead', iso(NOW + 2 * DAY + 1), null), holding('now', iso(NOW), iso(NOW + 1)),
    ]);
    expect((await read({ organization_id: ORG, $and: rule.where(NOW) })).map((row) => row.id)).toEqual(['now']);
  });
});
