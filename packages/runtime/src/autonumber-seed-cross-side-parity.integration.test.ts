// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #6468 — the engine's fallback seeding and the SQL driver's sequence bootstrap
 * must agree on the counter hiding in a stored record number.
 *
 * `renderAutonumber` composes `prefix + zero-padded(seq) + suffix`, so a format
 * with tokens after the `{0..0}` slot (`{000}-{YYYY}` → `001-2026`) does not end
 * in its counter. Both seeding paths used to assume it did, and each got it
 * wrong its own way over rows numbered 1..3:
 *
 *   - the engine took the LAST digit run — the year — and seeded `2026`, so the
 *     next number was `2027-2026`;
 *   - the SQL driver concatenated every digit of the tail and seeded `12026`, so
 *     the next number was `12027-2026`.
 *
 * Two different wrong answers for ONE dataset: the band a tenant received
 * depended on which driver happened to be running, and numbers burned that way
 * are not reclaimable. Fixing one side alone would have turned that into "one
 * right, one wrong" — still cross-driver inconsistency, and harder to spot.
 *
 * These cases are the convergence assertion itself: one format, one set of
 * stored rows, both real implementations, `toBe(sqlValue)` on the engine's
 * answer. `packages/objectql` and `packages/drivers/driver-sql` each pin their
 * own half; only this package can see both at once.
 *
 * ## The format-LESS fixture (#6555) — a second fork, in RENDERING
 *
 * #6468's four fixtures all DECLARE a format, so the two arms agreed on the
 * number's width by construction and only the counter was ever at stake. The
 * fifth fixture declares none, which is where the sides forked a second time:
 * the engine parsed the empty string and rendered `renderAutonumber`'s no-slot
 * branch (`11`), `driver-sql` substituted its own `'{0000}'` (`0011`). The
 * maintainer's route-3 ruling on #6555 put that default in the contract
 * (`DEFAULT_AUTONUMBER_FORMAT` / `resolveAutonumberFormat`, #7265) and both
 * generators now read it — driver-sql in #7263, the engine in #7262. That
 * fixture is therefore what makes THIS file assert a shared rendering rather
 * than only a shared counter, and it is the only case here whose two arms
 * disagreed on shape.
 *
 * ## The two arms
 *
 * Which implementation answers is decided by the driver's declared capability,
 * not by the test, so the two arms have to differ in it:
 *
 *   - `SqlDriver` declares `supports.autonumber`, so its own sequence bootstrap
 *     issues the number. That arm is the REAL driver over better-sqlite3.
 *   - A driver that declares no `autonumber` leaves the number to the ENGINE's
 *     fallback seeding. driver-odata is the shipped driver on that path
 *     (`supports = { transactionsUnsupported: true }`, and it creates records);
 *     booting it takes a remote OData service, so this arm is `makeStubDriver`
 *     below. What is under test on it is the engine, and the engine is real.
 *
 * ⛔ Do not point the engine arm at sqlite `:memory:`: both arms become the same
 * implementation, and `toBe()` passes because nothing distinguishes them.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

/** Date tokens render from the wall clock, so the clock is pinned. Only `Date`. */
const FIXED_NOW = new Date('2026-06-15T09:00:00Z');

/**
 * One object, one text field, one autonumber field. `format` is omitted from the
 * declaration entirely when it is `undefined` — a field carrying `format:
 * undefined` is not the same document as a field with no `format` key, and the
 * format-LESS case below is exactly what #6555 is about.
 */
function recSchema(format?: string) {
  return {
    name: 'rec',
    fields: {
      title: { type: 'text' },
      rec_no: format === undefined ? { type: 'autonumber' } : { type: 'autonumber', format },
    },
  } as any;
}

const legacyRows = (stored: string[]) =>
  stored.map((v, i) => ({ id: `l${i + 1}`, rec_no: v, title: `legacy ${i + 1}` }));

/** Equality and `$startsWith` are all the seeding scan asks; anything else is refused. */
function matchesWhere(row: Record<string, unknown>, where: Record<string, unknown> | undefined): boolean {
  return Object.entries(where ?? {}).every(([key, want]) => {
    if (key.startsWith('$')) throw new Error(`stub driver: unsupported logical operator ${key}`);
    if (want === null || typeof want !== 'object') return row[key] === want;
    return Object.entries(want).every(([op, value]) => {
      if (op === '$startsWith') return String(row[key]).startsWith(String(value));
      throw new Error(`stub driver: unsupported filter operator ${op}`);
    });
  });
}

/**
 * A store that declares no autonumber support and holds the rows it is given.
 * It answers the seeding scan's whole query — filter, `id` order, page size —
 * because the scan refuses to seed from a partial read. It offers no update or
 * delete: nothing here writes twice.
 */
function makeStubDriver() {
  const rows: Record<string, unknown>[] = [];
  return {
    name: 'stub',
    version: '0.0.0',
    supports: {},
    async connect() {},
    async disconnect() {},
    async checkHealth() { return true; },
    async find(_object: string, query?: { where?: Record<string, unknown>; limit?: number }) {
      const hits = rows
        .filter((row) => matchesWhere(row, query?.where))
        .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
      return typeof query?.limit === 'number' ? hits.slice(0, query.limit) : hits;
    },
    async create(_object: string, data: Record<string, unknown>) {
      const row = { id: `new_${rows.length + 1}`, ...data };
      rows.push(row);
      return { ...row };
    },
  };
}

/** The number the ENGINE's fallback seeding issues after `stored`. */
async function engineIssues(format: string | undefined, stored: string[]): Promise<string> {
  const driver = makeStubDriver();
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  engine.registry.registerObject(recSchema(format));
  // Land the pre-existing numbers straight in the store: going through the
  // engine would strip the caller-supplied autonumber values (#5503).
  for (const row of legacyRows(stored)) await driver.create('rec', row);

  const created = await engine.insert('rec', { title: 'next' });
  await engine.destroy();
  return created.rec_no;
}

/** The number the SQL DRIVER's sequence bootstrap issues after `stored`. */
async function sqlDriverIssues(format: string | undefined, stored: string[]): Promise<string> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  await driver.initObjects([recSchema(format)]);
  await (driver as any).knex('rec').insert(legacyRows(stored));

  const created = await driver.create('rec', { title: 'next' });
  await driver.disconnect();
  // [#15267] `SqlDriver.create()` declares the contract's
  // `Record<string, unknown>` now, so the record number is read as the string
  // this parity probe compares — it was reached through an `any` before.
  return String(created.rec_no);
}

interface Fixture {
  label: string;
  /** `undefined` = the field declares NO format at all (#6555). */
  format?: string;
  stored: string[];
  /** The counter both sides must reach, rendered through the same format. */
  expected: string;
  /** What each side issued before the fix — asserted absent, per side. */
  wasEngine?: string;
  wasDriver?: string;
}

const FIXTURES: Fixture[] = [
  {
    label: '`{000}-{YYYY}` — the counter leads, the year trails',
    format: '{000}-{YYYY}',
    stored: ['001-2026', '002-2026', '003-2026'],
    expected: '004-2026',
    wasEngine: '2027-2026',
    wasDriver: '12027-2026',
  },
  {
    label: '`CASE-{000}-{YYYY}` — text on both sides of the slot',
    format: 'CASE-{000}-{YYYY}',
    stored: ['CASE-001-2026', 'CASE-002-2026', 'CASE-003-2026'],
    expected: 'CASE-004-2026',
    // The engine already read this one correctly (a non-empty prefix anchored
    // it); the driver still concatenated the tail into 12026.
    wasDriver: 'CASE-12027-2026',
  },
  {
    label: '`D-{0000}` — no suffix (control: both sides were already right)',
    format: 'D-{0000}',
    stored: ['D-0001', 'D-0002', 'D-0003'],
    expected: 'D-0004',
  },
  {
    label: '`{0000}` — bare slot (control: both sides were already right)',
    format: '{0000}',
    stored: ['0001', '0002', '0003'],
    expected: '0004',
  },
  {
    // #6555's own bug report, and the reason this file can now assert a shared
    // RENDERING and not merely a shared counter. Every fixture above declares a
    // format, so all four agreed on width by construction; this is the one that
    // did not. Until #7262 the two arms answered `11` (engine, through
    // `renderAutonumber`'s no-slot branch) and `0011` (SQL, through its own
    // hardcoded `|| '{0000}'`) — one metadata document, two number shapes,
    // decided by which driver ran. Both sides now read the declared default
    // (`resolveAutonumberFormat`, #7265) and converge on `0011`.
    //
    // The counter itself was never in dispute here (#6468): the stored values
    // are bare and unanchored, `'10'` beats `'2'` numerically on both sides, and
    // `{0000}` renders prefix '' / suffix '' so neither seeding read moves.
    label: 'NO format declared — the contract default `{0000}` (#6555)',
    format: undefined,
    stored: ['1', '2', '10'],
    expected: '0011',
    wasEngine: '11',
  },
];

describe('autonumber seeding parity — engine fallback vs SQL driver (#6468)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  for (const f of FIXTURES) {
    it(`${f.label}: both sides issue ${f.expected}`, async () => {
      const engineValue = await engineIssues(f.format, f.stored);
      const sqlValue = await sqlDriverIssues(f.format, f.stored);

      // The convergence itself — one dataset, one answer, whichever driver runs.
      expect(engineValue).toBe(sqlValue);
      expect(engineValue).toBe(f.expected);
      if (f.wasEngine) expect(engineValue).not.toBe(f.wasEngine);
      if (f.wasDriver) expect(sqlValue).not.toBe(f.wasDriver);
    });
  }

  it('rows carrying an older rendered suffix belong to the same counter on both sides', async () => {
    // `{000}-{YYYY}` scopes its counter to the rendered PREFIX, which is '' —
    // one counter, only the displayed year moves. Last year's `007-2025` holds
    // counter 7, so both sides must continue at 8. A side that required the
    // suffix to match would restart at 4 and re-issue numbers already stored.
    const stored = ['005-2025', '006-2025', '007-2025', '003-2026'];

    const engineValue = await engineIssues('{000}-{YYYY}', stored);
    const sqlValue = await sqlDriverIssues('{000}-{YYYY}', stored);

    expect(engineValue).toBe(sqlValue);
    expect(engineValue).toBe('008-2026');
  });
});
