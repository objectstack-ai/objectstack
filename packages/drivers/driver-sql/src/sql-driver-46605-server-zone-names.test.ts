// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46605] A zoned date bucket binds the name the PostgreSQL server knows the
 * zone by (`pg-zone-names.ts`).
 *
 * Node resolves `Asia/Kolkata` to `Asia/Calcutta`, and a server may have one of
 * the two names only: `postgres:17` (Debian 13) has the new one, `postgres:14.4`
 * has `Europe/Kiev` and not `Europe/Kyiv`. The engine sends the resolved name,
 * so every zoned bucket of such a zone answered `22023`.
 *
 *  - **a stand-in server**, every run: the statements a real `SqlDriver` sends,
 *    answered at knex's own client seam by a server that has only the names
 *    given to it and refuses any other. This is the half that is red without
 *    the fix on every machine: it needs no server.
 *  - **live postgres**, where `OS_TEST_POSTGRES_URL` is provisioned: every zone
 *    the runtime resolves, which is every zone the localization setting takes
 *    (it admits any name `Intl` resolves, its option list included), buckets as
 *    the in-memory path does. On a server without the old names, `postgres:17`
 *    for one, this is red without the fix too, and one case holds CI's server to it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bucketDateKey } from '@objectstack/core';
import { SqlDriver } from '../src/index.js';
import { EXPECT_LIVE_DIALECTS, PG_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const TABLE = 'os46605_zone_names';
const resolved = (zone: string): string => new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;

/** The four zones of the card: the name a person picks, and the old one. */
const RENAMED = [
  ['Asia/Kolkata', 'Asia/Calcutta'],
  ['Asia/Ho_Chi_Minh', 'Asia/Saigon'],
  ['Europe/Kyiv', 'Europe/Kiev'],
  ['America/Argentina/Buenos_Aires', 'America/Buenos_Aires'],
] as const;

type Sent = { sql: string; bindings: unknown[] };

/** A `SqlDriver` on PostgreSQL whose server is `names`: it answers them, and refuses a zone outside them. */
function standIn(names: readonly string[] | 'no such view') {
  const driver = new SqlDriver({ client: 'pg', connection: { host: 'stand-in.invalid' } });
  const sent: Sent[] = [];
  const pgError = (code: string, message: string) => Object.assign(new Error(message), { code, severity: 'ERROR' });
  const client = (driver as unknown as { knex: { client: Record<string, unknown> } }).knex.client;
  client.acquireConnection = async () => ({ __knexUid: 'stand-in' });
  client.releaseConnection = async () => {};
  client._query = async (_connection: unknown, query: Sent & { response?: unknown }) => {
    sent.push({ sql: query.sql, bindings: [...(query.bindings ?? [])] });
    let rows: unknown[] = [];
    if (query.sql.includes('pg_timezone_names')) {
      if (names === 'no such view') throw pgError('42P01', 'relation "pg_catalog.pg_timezone_names" does not exist');
      rows = names.map((name) => ({ name }));
    }
    const zone = query.bindings?.find((b) => typeof b === 'string' && b.includes('/')) as string | undefined;
    if (zone !== undefined && names !== 'no such view' && !names.includes(zone)) {
      throw pgError('22023', `time zone "${zone}" not recognized`);
    }
    query.response = { command: 'SELECT', rows, rowCount: rows.length, fields: [] };
    return query;
  };
  return { driver, sent, asked: () => sent.filter((s) => s.sql.includes('pg_timezone_names')).length };
}

const byDay = (zone: string) => ({
  groupBy: [{ field: 'at', dateGranularity: 'day' as const }],
  aggregations: [{ function: 'count' as const, alias: 'n' }],
  timezone: resolved(zone),
});
const zoneSent = (sent: readonly Sent[]) => sent[sent.length - 1]!.bindings.find((b) => typeof b === 'string' && b.includes('/'));

describe('[#46605] the zone name a PostgreSQL server knows', () => {
  // Which of two names is the resolved one is the runtime's tz data; that a
  // server may lack it is what the cases below are about, whichever it is.
  it.each(RENAMED)('%s: a server that has only this name is sent it, whichever name was picked', async (picked, old) => {
    for (const chosen of [picked, old]) {
      const { driver, sent } = standIn(['Asia/Shanghai', picked]);
      await driver.aggregate(TABLE, byDay(chosen));
      expect(zoneSent(sent)).toBe(picked);
      expect(driver.dateBucketSql(TABLE, 'at', 'day', resolved(chosen))).toContain(`'${picked}'`);
    }
  });

  it.each(RENAMED)('%s: a server that has only the old name %s is sent that one', async (picked, old) => {
    for (const chosen of [picked, old]) {
      const { driver, sent } = standIn(['Asia/Shanghai', old]);
      await driver.aggregate(TABLE, byDay(chosen));
      expect(zoneSent(sent)).toBe(old);
    }
  });

  it.each(RENAMED)('%s: a server that has the old name %s too is sent the one the runtime resolves', async (picked, old) => {
    for (const chosen of [picked, old]) {
      const { driver, sent } = standIn(['Asia/Shanghai', picked, old]);
      await driver.aggregate(TABLE, byDay(chosen));
      expect(zoneSent(sent)).toBe(resolved(chosen));
    }
  });

  it('asks the server once: at connect(), or at the first zoned bucket, and never for a UTC one', async () => {
    const connected = standIn(['Asia/Kolkata', 'Asia/Shanghai']);
    await connected.driver.connect();
    expect(connected.asked()).toBe(1);
    // The printed statement is right before any aggregate ran.
    expect(connected.driver.dateBucketSql(TABLE, 'at', 'day', resolved('Asia/Kolkata'))).toContain(`'Asia/Kolkata'`);
    await connected.driver.aggregate(TABLE, byDay('Asia/Kolkata'));
    expect(connected.asked()).toBe(1);

    const unconnected = standIn(['Asia/Kolkata', 'Asia/Shanghai']);
    await unconnected.driver.aggregate(TABLE, { ...byDay('UTC'), timezone: undefined });
    expect(unconnected.asked()).toBe(0);
    await unconnected.driver.aggregate(TABLE, byDay('Asia/Kolkata'));
    await unconnected.driver.aggregate(TABLE, byDay('Asia/Shanghai'));
    expect(unconnected.asked()).toBe(1);
  });

  it('sends the resolved name to a server without the view, and to one that has no name for the zone', async () => {
    const without = standIn('no such view');
    await without.driver.connect();
    await without.driver.aggregate(TABLE, byDay('Asia/Kolkata'));
    expect(zoneSent(without.sent)).toBe(resolved('Asia/Kolkata'));
    expect(without.asked()).toBe(1);

    // Refused by the server, never read as another zone.
    const lacking = standIn(['Asia/Shanghai']);
    await expect(lacking.driver.aggregate(TABLE, byDay('Asia/Kolkata'))).rejects.toMatchObject({ code: 'DATABASE_ERROR' });
    expect(zoneSent(lacking.sent)).toBe(resolved('Asia/Kolkata'));
  });
});

/** Instants whose local day differs from the UTC day, east and west, in winter and in summer. */
const INSTANTS = ['2026-01-15T00:30:00.000Z', '2026-01-31T23:30:00.000Z', '2026-07-05T23:30:00.000Z', '2026-07-01T03:30:00.000Z'];

function bucketsInMemory(granularity: 'day' | 'week' | 'month', zone: string): [string, number][] {
  const counts = new Map<string, number>();
  for (const at of INSTANTS) {
    const key = String(bucketDateKey(at, granularity, zone));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort();
}

declareDialectCell(PG_CELL, 'every zone of the localization setting', (cell) => {
  describe(`[#46605] every zone buckets on ${cell.label}`, () => {
    let driver: SqlDriver;

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.connect();
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.initObjects([{ name: TABLE, fields: { at: { type: 'datetime' } } }]);
      for (const [i, at] of INSTANTS.entries()) await driver.create(TABLE, { id: `r${i}`, at }, { bypassTenantAudit: true });
    });

    afterAll(async () => {
      await driver?.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver?.disconnect();
    });

    const buckets = async (granularity: 'day' | 'week' | 'month', zone: string) => {
      const rows = (await driver.aggregate(TABLE, {
        groupBy: [{ field: 'at', dateGranularity: granularity }],
        aggregations: [{ function: 'count', alias: 'n' }],
        timezone: resolved(zone),
      })) as Record<string, unknown>[];
      return rows.map((r): [string, number] => [String(r.at), Number(r.n)]).sort();
    };

    // CI's own server alone: a developer's may have both names, and the cases below hold there too.
    it.runIf(EXPECT_LIVE_DIALECTS)('the server of CI does not list `Asia/Calcutta`, so the cases below can be red', async () => {
      const { rows } = (await driver.execute(
        `select name from pg_catalog.pg_timezone_names where name in ('Asia/Calcutta', 'Asia/Kolkata')`,
      )) as { rows: unknown };
      expect(rows).toEqual([{ name: 'Asia/Kolkata' }]);
    });

    it.each(RENAMED.flat())('%s, by day, week and month', async (zone) => {
      for (const g of ['day', 'week', 'month'] as const) expect(await buckets(g, zone), g).toEqual(bucketsInMemory(g, zone));
    });

    it('every zone the runtime resolves, by day', async () => {
      const zones = (Intl as typeof Intl & { supportedValuesOf(k: 'timeZone'): string[] }).supportedValuesOf('timeZone').filter((zone) => resolved(zone).includes('/'));
      expect(zones).toEqual(expect.arrayContaining(RENAMED.map(([picked]) => resolved(picked))));
      const wrong: string[] = [];
      for (const zone of zones) {
        const got = await buckets('day', zone).catch((e: { cause?: Error } & Error) => e.cause?.message ?? e.message);
        if (JSON.stringify(got) !== JSON.stringify(bucketsInMemory('day', zone))) wrong.push(`${zone}: ${JSON.stringify(got)}`);
      }
      expect(wrong).toEqual([]);
    });

    it('a driver nobody connected reads the names inside the caller’s transaction', async () => {
      const own = new SqlDriver({ ...cell.config(), pool: { min: 0, max: 1 } });
      try {
        const trx = await own.beginTransaction();
        // Ended either way: the pool has one connection, and a held one would keep `disconnect()` waiting.
        const rows = await own.aggregate(TABLE, byDay('Asia/Kolkata'), { transaction: trx } as never).finally(() => own.rollback(trx));
        expect(rows.length).toBe(bucketsInMemory('day', 'Asia/Kolkata').length);
      } finally {
        await own.disconnect();
      }
    });
  });
});
