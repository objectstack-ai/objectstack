// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The orphaned rule-grant sweep judges EVERY rule and EVERY rule grant, reads
 * no more than the rules and the orphans, and a read that does not answer in
 * full revokes nothing.
 *
 * ## The defect
 *
 * `SharingRuleService.sweepOrphanedRuleGrants` (run at every boot) read the
 * rule ids and the `source: 'rule'` grants with one engine read each, capped
 * at 100,000 rows. Two silent failures followed:
 *
 * - a rule list cut short left live rules out of the live set, so their
 *   grants were revoked as orphans (lost access, no warning);
 * - a grant list cut short never saw the orphans past the cap, so a grant
 *   whose rule is gone kept answering, on every boot.
 *
 * Paged, it then read every rule grant at every boot: 26.5 of the 27 minutes a
 * start took on PostgreSQL with 50 million of them. It now asks the database
 * which rules the grants name, in grouped reads, and reads the grants of the
 * rules nobody serves (`orphaned-rule-grants.ts`).
 *
 * ## What is pinned
 *
 * - with more rules and more rule grants than a capped read returns, the
 *   sweep revokes exactly the orphans (all of them past the cap) and keeps
 *   every grant of a live rule (those of the rules past the cap included),
 *   and a second pass revokes nothing;
 * - the rules and the orphans are read in pages: more pages of rules than the
 *   cap holds, every read at the service's page size, and none answered twice
 *   (the revocation count is exact);
 * - what the sweep reads does not change with the number of live grants;
 * - a page that fails rejects the sweep before any revocation, no grant
 *   deleted: a page of the rules past the cap, and the grant read after the
 *   page holding every orphan (so the orphans were already read);
 * - a grouped read that fails does not end the sweep: every grant is read
 *   instead, so a database that refuses that statement at each start does not
 *   keep the orphans answering;
 * - on a table whose equality folds case or trailing spaces, where a grouped
 *   read can hide an orphan behind a live rule, exactly the orphans still go;
 * - the production page size is unchanged: a service built without the seam
 *   reads at `DECLARED_RULE_RECONCILE_PAGE`, which is 1,000.
 *
 * ## Why a few hundred rows, on a real driver
 *
 * The defect was a single read capped at 100,000 rows, and a fixture past
 * that cap took about 200,000 seeded rows and over 10 s of CI wall. The sweep
 * reads through the keyset pager at whatever page size the service is built
 * with (`keysetPageSize`, the test seam), so here it pages at {@link PAGE}
 * rows and the fixture passes a stand-in cap of {@link CAP} rows
 * (`CAP_PAGES` pages): what is under test is that the read keeps going past a
 * full read's worth of rows, every page of them, and that does not depend on
 * where the page boundary sits. A read capped again, at any size, is caught
 * by the read limits (each read must ask for exactly one page) and by the
 * orphans past the cap.
 *
 * The ids are laid out so that each cap, restored alone, is caught on its
 * own: the grants of the rules past the rule cap sort FIRST among the grants
 * (a capped rule read would revoke them), and the orphans sort LAST (a capped
 * grant read would never see them). A real `SqlDriver` behind a real
 * `ObjectQL` answers the keyset read (`$gt` on `id`, ordered by `id`) the way
 * production does, which a fake would have to imitate. One fixture is seeded
 * for these cases: the failing-read ones revoke nothing, so they run first
 * against it, and the case that sweeps runs last. The cases after them each
 * store their own few grants.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { DECLARED_RULE_RECONCILE_PAGE } from './declared-rule-reconcile.js';
import { findOrphanedRuleGrants, type OrphanedRuleGrantPort } from './orphaned-rule-grants.js';

/** Rows per keyset page, set through the service's test seam. */
const PAGE = 10;
/** Pages a capped read would have returned, and the stand-in cap they make. */
const CAP_PAGES = 20;
const CAP = PAGE * CAP_PAGES;
/** Rules, and orphans, past the cap: more than two pages of each. */
const PAST_CAP = 25;
const ORG = 'org_39851_sweep';

const SHARE_FIELDS: Record<string, Record<string, unknown>> = Object.fromEntries(
  ['organization_id', 'object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level', 'source', 'source_id']
    .map((name) => [name, { type: 'text', name, label: name }]),
);
SHARE_FIELDS.id = { type: 'text', name: 'id', label: 'Id', primary: true };

const RULE_FIELDS: Record<string, Record<string, unknown>> = Object.fromEntries(
  ['organization_id', 'name', 'object_name'].map((name) => [name, { type: 'text', name, label: name }]),
);
RULE_FIELDS.id = { type: 'text', name: 'id', label: 'Id', primary: true };

const pad = (i: number) => String(i).padStart(6, '0');
const ruleId = (i: number) => `rule_${pad(i)}`;

/** Grants of the rules past the rule cap: their ids sort before every other grant. */
const PAST_RULE_CAP_GRANTS = Array.from({ length: PAST_CAP }, (_, k) => `g_a_${pad(k)}`);
/** Grants of the first rule, enough to fill the grant cap on their own. */
const LIVE_GRANTS = CAP;
/** Grants whose rule is gone: their ids sort after every other grant. */
const ORPHANS = Array.from({ length: PAST_CAP }, (_, k) => `g_z_${pad(k)}`);

let driver: SqlDriver;
let ql: ObjectQL;
let rules: SharingRuleService;
let warn: ReturnType<typeof vi.fn>;

async function bulk(object: string, rows: Record<string, unknown>[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) await driver.bulkCreate(object, rows.slice(i, i + 500));
}

function grant(id: string, sourceId: string): Record<string, unknown> {
  return { id, organization_id: ORG, object_name: 'os39851_deal', record_id: id, recipient_type: 'user', recipient_id: 'usr_39851', access_level: 'read', source: 'rule', source_id: sourceId };
}

/**
 * How many grants the table holds: all of them, or those whose id starts
 * with `prefix` (`g_a_`, `g_b_`, `g_z_`). One aggregate read on the driver,
 * so asserting on the table adds no read the sweep's trace would see.
 */
async function grantCount(prefix?: string): Promise<number> {
  const where = prefix ? { id: { $gte: prefix, $lt: `${prefix}~` } } : undefined;
  return driver.count('sys_record_share', (where ? { where } : {}) as never);
}

/**
 * Every engine read of the sweep's two tables, as its `limit`, per table; the
 * `failOn`th read (1-based) of `failing` throws a driver error.
 */
function traceReads(failing?: string, failOn?: number): Record<string, unknown[]> {
  const reads: Record<string, unknown[]> = { sys_sharing_rule: [], sys_record_share: [] };
  const find = ql.find.bind(ql);
  vi.spyOn(ql, 'find').mockImplementation((async (o: string, options: any) => {
    const limits = reads[o];
    if (limits) {
      limits.push(options?.limit);
      if (o === failing && limits.length === failOn) throw new Error('SQLITE_IOERR: disk I/O error');
    }
    return find(o, options);
  }) as never);
  return reads;
}

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => 'isolated');
  ql.registerObject({ name: 'sys_record_share', label: 'Record Share', isSystem: true, fields: SHARE_FIELDS } as never);
  ql.registerObject({ name: 'sys_sharing_rule', label: 'Sharing Rule', isSystem: true, fields: RULE_FIELDS } as never);
  await driver.initObjects([
    { name: 'sys_record_share', fields: SHARE_FIELDS } as never,
    { name: 'sys_sharing_rule', fields: RULE_FIELDS } as never,
  ]);

  // Inserted in id order, so an unordered capped read returns the lowest ids.
  await bulk('sys_sharing_rule', Array.from({ length: CAP + PAST_CAP }, (_, i) => ({
    id: ruleId(i), organization_id: ORG, name: `os39851_rule_${pad(i)}`, object_name: 'os39851_deal',
  })));
  await bulk('sys_record_share', [
    ...PAST_RULE_CAP_GRANTS.map((id, k) => grant(id, ruleId(CAP + k))),
    ...Array.from({ length: LIVE_GRANTS }, (_, i) => grant(`g_b_${pad(i)}`, ruleId(0))),
    ...ORPHANS.map((id, k) => grant(id, `rule_gone_${pad(k)}`)),
  ]);

  warn = vi.fn();
  const sharing = new SharingService({ engine: ql as never });
  rules = new SharingRuleService({
    engine: ql as never, sharing, keysetPageSize: PAGE, logger: { warn, info: vi.fn(), error: vi.fn() } as never,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  warn.mockClear();
});

afterAll(async () => {
  await driver?.disconnect?.();
});

describe('a sweep read that fails part-way revokes nothing', () => {
  it('the grant read fails after the page holding the orphans: the sweep rejects and no grant is deleted', async () => {
    const before = await grantCount();
    // Every page of orphans is read; the closing read after the last one fails.
    const closingRead = Math.ceil(PAST_CAP / PAGE) + 1;
    const reads = traceReads('sys_record_share', closingRead);
    const deletes = vi.spyOn(ql, 'delete');
    await expect(rules.sweepOrphanedRuleGrants()).rejects.toThrow('SQLITE_IOERR');
    expect(reads.sys_record_share).toHaveLength(closingRead);
    expect(deletes).not.toHaveBeenCalled();
    expect(await grantCount()).toBe(before);
    expect(await grantCount('g_z_')).toBe(PAST_CAP);
  });

  it('a page of the rules past the cap fails: the sweep rejects and no grant is deleted', async () => {
    const before = await grantCount();
    traceReads('sys_sharing_rule', CAP / PAGE + 1);
    const deletes = vi.spyOn(ql, 'delete');
    await expect(rules.sweepOrphanedRuleGrants()).rejects.toThrow('SQLITE_IOERR');
    expect(deletes).not.toHaveBeenCalled();
    expect(await grantCount()).toBe(before);
  });
});

describe('more rules and more rule grants than a capped read returns', () => {
  it('the sweep revokes exactly the orphans past the cap, keeps every live grant, and a second pass revokes nothing', async () => {
    expect(await grantCount()).toBe(PAST_CAP + LIVE_GRANTS + PAST_CAP);
    expect(await grantCount('g_z_')).toBe(PAST_CAP);
    const { sys_sharing_rule: ruleReads, sys_record_share: grantReads } = traceReads();

    expect(await rules.sweepOrphanedRuleGrants()).toBe(PAST_CAP);

    // Every orphan is gone; the grants of the rules past the rule cap, and
    // every grant of a live rule, stay; nothing else is touched.
    expect(await grantCount('g_z_')).toBe(0);
    expect(await grantCount('g_a_')).toBe(PAST_CAP);
    expect(await grantCount('g_b_')).toBe(LIVE_GRANTS);
    expect(await grantCount()).toBe(PAST_CAP + LIVE_GRANTS);
    expect(warn).toHaveBeenCalledWith('[sharing-rule] revoked rule grants whose rule row no longer exists', { grants: PAST_CAP });

    // Paged: more pages than the cap holds, each read asking for one page.
    expect(ruleReads.length).toBeGreaterThan(CAP / PAGE);
    expect(new Set(ruleReads)).toEqual(new Set([PAGE]));
    expect(new Set(grantReads)).toEqual(new Set([PAGE]));
    // Every page once: the rows' pages and the one empty read that ends each
    // read. Of the grants, the orphans' pages alone.
    expect(ruleReads).toHaveLength(Math.ceil((CAP + PAST_CAP) / PAGE) + 1);
    expect(grantReads).toHaveLength(Math.ceil(PAST_CAP / PAGE) + 1);

    expect(await rules.sweepOrphanedRuleGrants()).toBe(0);
    expect(await grantCount()).toBe(PAST_CAP + LIVE_GRANTS);
  });
});

describe('the production page size', () => {
  it('a service built without the seam sweeps at DECLARED_RULE_RECONCILE_PAGE, which is 1,000 rows', async () => {
    expect(DECLARED_RULE_RECONCILE_PAGE).toBe(1000);
    const production = new SharingRuleService({
      engine: ql as never,
      sharing: new SharingService({ engine: ql as never }),
      logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } as never,
    });
    await bulk('sys_record_share', ORPHANS.map((id, k) => grant(id, `rule_gone_${pad(k)}`)));
    const reads = traceReads();

    expect(await production.sweepOrphanedRuleGrants()).toBe(PAST_CAP);

    // Every row fits one production page: one page each, and the empty read that ends it.
    expect(reads.sys_sharing_rule).toEqual([DECLARED_RULE_RECONCILE_PAGE, DECLARED_RULE_RECONCILE_PAGE]);
    expect(reads.sys_record_share).toEqual([DECLARED_RULE_RECONCILE_PAGE, DECLARED_RULE_RECONCILE_PAGE]);
  });
});

/** A second engine on a table of its own, so a case decides every grant in it. */
interface Bench {
  /** Stores rules and grants, in place of the ones before. */
  store(ruleIds: string[], grants: Record<string, unknown>[]): Promise<void>;
  sweep(served?: { declared?: string[]; organizations?: string[] | null; refused?: string }): Promise<number>;
  /** Gives a stored rule another name than the one {@link store} gave it. */
  name(ruleId: string, name: string): Promise<void>;
  /** The engine's own read. */
  find: OrphanedRuleGrantPort['find'];
  /** The ids of the grants still stored. */
  left(): Promise<string[]>;
  /** The statements sent and the rows they returned, since the last store. */
  cost(): { statements: number; rows: number };
  /** Fails these reads of the grants (1-based), grouped ones and pages counted together. */
  failOnReads(...reads: number[]): void;
  close(): Promise<void>;
}

async function openBench(columns = 'text'): Promise<Bench> {
  const db = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const knex = (db as unknown as { knex: any }).knex;
  await knex.raw(`create table sys_record_share (id text primary key, ${Object.keys(SHARE_FIELDS).filter((f) => f !== 'id').map((f) => `${f} ${columns}`).join(', ')})`);
  await knex.raw('create index share_source on sys_record_share (source, source_id)');
  const engine = new ObjectQL();
  engine.registerDriver(db as never, true);
  await engine.init();
  engine.setTenancyPostureProvider(() => 'isolated');
  engine.registerObject({ name: 'sys_record_share', label: 'Record Share', isSystem: true, fields: SHARE_FIELDS } as never);
  engine.registerObject({ name: 'sys_sharing_rule', label: 'Sharing Rule', isSystem: true, fields: RULE_FIELDS } as never);
  await db.initObjects([
    { name: 'sys_record_share', fields: SHARE_FIELDS } as never,
    { name: 'sys_sharing_rule', fields: RULE_FIELDS } as never,
  ]);
  let statements = 0;
  let rows = 0;
  let reads = 0;
  let failing: number[] = [];
  knex.on('query', () => { statements += 1; });
  knex.on('query-response', (answer: unknown) => { rows += Array.isArray(answer) ? answer.length : 0; });
  // Every read of the grants, grouped or not, counted together.
  for (const verb of ['find', 'aggregate'] as const) {
    const read = (engine as any)[verb].bind(engine);
    (engine as any)[verb] = async (object: string, ...rest: unknown[]) => {
      if (object === 'sys_record_share' && failing.includes(++reads)) throw new Error('SQLITE_IOERR: disk I/O error');
      return read(object, ...rest);
    };
  }
  const reset = () => { statements = 0; rows = 0; reads = 0; failing = []; };
  return {
    async store(ruleIds, grants) {
      for (const table of ['sys_record_share', 'sys_sharing_rule']) await knex(table).delete();
      for (const id of ruleIds) await knex('sys_sharing_rule').insert({ id, organization_id: ORG, name: `name_of_${id}` });
      for (let i = 0; i < grants.length; i += 100) await knex('sys_record_share').insert(grants.slice(i, i + 100));
      reset();
    },
    async sweep({ declared = [], organizations = [], refused } = {}) {
      const service = new SharingRuleService({
        engine: engine as never,
        sharing: new SharingService({ engine: engine as never }),
        logger: { warn, info: vi.fn(), error: vi.fn() } as never,
        declaredRules: {
          list: async () => declared.map((name) => ({
            name, label: name, description: null, object: 'os39851_deal', criteria: { amount: 1 },
            recipientType: 'user', recipientId: 'usr_39851', accessLevel: 'read', active: true,
          })),
          refused: async () => (refused ? [{ name: refused, reason: 'ambiguous', message: 'two packages hold it.', candidates: [] }] : []),
        } as never,
      });
      if (organizations === null) service.setDeclaredRuleScopesUnknown();
      else service.setDeclaredRuleScopes(organizations);
      return service.sweepOrphanedRuleGrants();
    },
    name: async (id, name) => { await knex('sys_sharing_rule').where({ id }).update({ name }); },
    find: (object, options) => engine.find(object, options as never),
    left: async () => (await knex('sys_record_share').select('id').orderBy('id')).map((r: { id: string }) => r.id),
    cost: () => ({ statements, rows }),
    failOnReads: (...which) => { failing = which; },
    close: async () => { await db.disconnect(); },
  };
}

const inOrg = (id: string, sourceId: string | null, organization: string | null = ORG): Record<string, unknown> =>
  ({ ...grant(id, sourceId as string), organization_id: organization });

describe('what the sweep reads follows the rules, not the grants', () => {
  let bench: Bench;
  beforeAll(async () => { bench = await openBench(); });
  afterAll(async () => { await bench.close(); });

  it('sixteen times the live grants cost the same statements and the same rows', async () => {
    const stored = ['rule_a', 'rule_b', 'rule_c'];
    const declared = ['share_red', 'share_blue'];
    const costOf = async (perRule: number) => {
      await bench.store(stored, [...stored, ...declared].flatMap((rule) =>
        Array.from({ length: perRule }, (_, i) => inOrg(`${rule}_${pad(i)}`, rule))));
      expect(await bench.sweep({ declared, organizations: [ORG] })).toBe(0);
      const cost = bench.cost();
      expect(await bench.left()).toHaveLength(5 * perRule);
      return cost;
    };
    const few = await costOf(25);
    expect(await costOf(400)).toEqual(few);
    // Rows: the three stored rules and the count that closes their read, a group per rule the grants name,
    // and one per declared rule and organization.
    // Of the statements, three read the grants; one of those serves every declared rule.
    expect(few).toEqual({ statements: 7, rows: 11 });
  });
});

describe('which grants go', () => {
  let bench: Bench;
  beforeAll(async () => { bench = await openBench(); });
  afterAll(async () => { await bench.close(); });

  it('a grant naming no rule goes, a hand-made share of the same source id stays', async () => {
    await bench.store(['rule_live'], [
      inOrg('a_live', 'rule_live'), inOrg('b_null', null), inOrg('c_empty', ''), inOrg('d_gone', 'rule_gone'),
      { ...inOrg('e_manual', 'rule_gone'), source: 'manual' },
    ]);
    expect(await bench.sweep()).toBe(3);
    expect(await bench.left()).toEqual(['a_live', 'e_manual']);
    expect(warn).toHaveBeenCalledWith('[sharing-rule] revoked rule grants whose rule row no longer exists', { grants: 3 });
  });

  it('a declared rule keeps its grants in the organizations it is served in and loses the others', async () => {
    const grants = [inOrg('a', 'share_red', 'org_a'), inOrg('b', 'share_red', 'org_b'), inOrg('c', 'share_red', 'org_c'), inOrg('d', 'share_red', null)];
    await bench.store([], [...grants, inOrg('e', 'share_blue', 'org_b'), inOrg('f', 'share_blue', 'org_d')]);
    expect(await bench.sweep({ declared: ['share_red', 'share_blue'], organizations: ['org_a', 'org_b'] })).toBe(3);
    expect(await bench.left()).toEqual(['a', 'b', 'e']);
  });

  it('a declaration a stored rule of its name replaces in one organization loses its grants there alone', async () => {
    await bench.store(['share_red_row'], [inOrg('a', 'share_red', 'org_a'), inOrg('b', 'share_red'), inOrg('c', 'share_red_row')]);
    await bench.name('share_red_row', 'share_red');
    expect(await bench.sweep({ declared: ['share_red'], organizations: ['org_a', ORG] })).toBe(1);
    expect(await bench.left()).toEqual(['a', 'c']);
  });

  it('hundreds of vanished rules among hundreds of live ones: every orphan goes, and only they', async () => {
    const live = Array.from({ length: 700 }, (_, i) => `rule_live_${pad(i)}`);
    const gone = Array.from({ length: 450 }, (_, i) => `rule_gone_${pad(i)}`);
    await bench.store(live, [...gone, ...live].map((rule) => inOrg(`g_${rule}`, rule)));
    expect(await bench.sweep()).toBe(gone.length);
    expect(await bench.left()).toEqual(live.map((rule) => `g_${rule}`));
  });

  it('organizations that could not be read revoke no declared grant, and a vanished rule still loses its own', async () => {
    await bench.store([], [inOrg('a', 'share_red', 'org_a'), inOrg('b', 'share_red', 'org_z'), inOrg('c', 'rule_gone')]);
    expect(await bench.sweep({ declared: ['share_red'], organizations: null })).toBe(1);
    expect(await bench.left()).toEqual(['a', 'b']);
  });

  it('a refused name loses its grants, reported as a refusal and not counted as a vanished rule', async () => {
    await bench.store([], [inOrg('a', 'share_twice'), inOrg('b', 'rule_gone')]);
    expect(await bench.sweep({ refused: 'share_twice' })).toBe(2);
    expect(await bench.left()).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('two packages hold it.'), expect.objectContaining({ name: 'share_twice' }));
    expect(warn).toHaveBeenCalledWith('[sharing-rule] revoked rule grants whose rule row no longer exists', { grants: 1 });
  });

  describe('a read of the grants that fails', () => {
    const served = { declared: ['share_red'], organizations: ['org_a'] };
    const store = () => bench.store([], [
      inOrg('a', 'rule_gone'), inOrg('b', null), inOrg('c', 'share_red', 'org_a'), inOrg('d', 'share_red', 'org_z'),
    ]);
    const grouped = [1, 2, 3];

    it.each(grouped)('grouped read %i: every grant is read instead, exactly the orphans go, and it is said', async (n) => {
      await store();
      bench.failOnReads(n);
      expect(await bench.sweep(served)).toBe(3);
      expect(await bench.left()).toEqual(['c']);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('reads every rule grant instead'),
        { error: 'SQLITE_IOERR: disk I/O error' },
      );
    });

    it('a page: the sweep rejects and nothing is revoked, whichever page it is', async () => {
      let read = grouped.length + 1;
      for (; ; read += 1) {
        await store();
        bench.failOnReads(read);
        const outcome = await bench.sweep(served).then((revoked) => revoked, (error: Error) => error);
        if (outcome === 3) break; // past the last read: the sweep answered
        expect(String(outcome)).toContain('SQLITE_IOERR');
        expect(await bench.left()).toEqual(['a', 'b', 'c', 'd']);
      }
      // A page and a closing read for each of the three sets of orphans.
      expect(read - 1 - grouped.length).toBe(6);
    });

    it('a grouped read and then a page: the sweep rejects and nothing is revoked', async () => {
      await store();
      bench.failOnReads(1, 2);
      await expect(bench.sweep(served)).rejects.toThrow('SQLITE_IOERR');
      expect(await bench.left()).toEqual(['a', 'b', 'c', 'd']);
    });
  });
});

describe.each([
  ['case', 'text collate nocase', 'RULE_LIVE'],
  ['trailing spaces', 'text collate rtrim', 'rule_live '],
])('a table whose equality folds %s', (_folds, columns, lookalike) => {
  let bench: Bench;
  beforeAll(async () => { bench = await openBench(columns); });
  afterAll(async () => { await bench.close(); });

  it.each([['first', 'a', 'z'], ['last', 'z', 'a']])(
    'an orphan spelled almost like a live rule goes and the rule keeps its grants, the orphan stored %s',
    async (_where, orphan, live) => {
      await bench.store(['rule_live'], [inOrg(orphan, lookalike), inOrg(live, 'rule_live')]
        .sort((x, y) => String(x.id).localeCompare(String(y.id))));
      expect(await bench.sweep()).toBe(1);
      expect(await bench.left()).toEqual([live]);
    },
  );
});

/**
 * The folds MySQL applies and SQLite has no collation for: the grouped reads are
 * answered as such a database groups and matches, the pages by the real engine.
 */
describe.each<[string, (text: string) => string, string, string]>([
  ['accents and case', (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), 'resume', 'r\u00e9sum\u00e9'],
  ['case, the Turkish way', (text) => text.toLocaleLowerCase('tr'), 'division', 'DIVISION'.replaceAll('I', '\u0130')],
  ['full-width digits', (text) => text.normalize('NFKC').toLowerCase(), '123', '\uff11\uff12\uff13'],
])('a database that folds %s', (_folds, fold, live, lookalike) => {
  let bench: Bench;
  beforeAll(async () => { bench = await openBench(); });
  afterAll(async () => { await bench.close(); });

  it.each([['first', [lookalike, live]], ['last', [live, lookalike]]])('the look-alike stored %s is the one orphan', async (_where, ids) => {
    await bench.store([], ids.map((id, i) => inOrg(`g_${i}`, id)));
    const groups = (named?: string[]) => {
      const first = new Map<string, string>();
      for (const id of ids) if (!first.has(fold(id)) && (!named || named.some((name) => fold(name) === fold(id)))) first.set(fold(id), id);
      return [...first.values()].map((source_id) => ({ source_id }));
    };
    const orphans = await findOrphanedRuleGrants(
      { find: bench.find, aggregate: async (query: any) => groups(query.where.source_id?.$in) },
      { everywhere: new Set([live]), inOrganizations: new Map() },
    );
    expect(orphans).toEqual([{ id: `g_${ids.indexOf(lookalike)}`, sourceId: lookalike }]);
  });
});
