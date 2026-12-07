// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The orphaned rule-grant sweep judges EVERY rule and EVERY rule grant, and a
 * read that does not answer in full revokes nothing.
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
 * ## What is pinned
 *
 * - with more rules and more rule grants than a capped read returns, the
 *   sweep revokes exactly the orphans (all of them past the cap) and keeps
 *   every grant of a live rule (those of the rules past the cap included),
 *   and a second pass revokes nothing;
 * - both reads are paged: more pages each than the cap holds, every read at
 *   the service's page size, and none answered twice (the revocation count is
 *   exact);
 * - a read that fails rejects the sweep before any revocation, no grant
 *   deleted: a page of the rules past the cap, and the grant read after the
 *   page holding every orphan (so the orphans were already read);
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
 * by the read limits (each read must ask for exactly one page, and there must
 * be more pages than the cap holds) and by the orphans past the cap.
 *
 * The ids are laid out so that each cap, restored alone, is caught on its
 * own: the grants of the rules past the rule cap sort FIRST among the grants
 * (a capped rule read would revoke them), and the orphans sort LAST (a capped
 * grant read would never see them). A real `SqlDriver` behind a real
 * `ObjectQL` answers the keyset read (`$gt` on `id`, ordered by `id`) the way
 * production does, which a fake would have to imitate. One fixture is seeded
 * for the file: the failing-read cases revoke nothing, so they run first
 * against it, and the case that sweeps runs last.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { DECLARED_RULE_RECONCILE_PAGE } from './declared-rule-reconcile.js';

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
    // Every page of grants is read, the orphans' page last; the closing read after it fails.
    const closingRead = Math.ceil(before / PAGE) + 1;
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
    expect(grantReads.length).toBeGreaterThan(CAP / PAGE);
    expect(new Set(grantReads)).toEqual(new Set([PAGE]));
    // Every page once: the rows' pages and the one empty read that ends each read.
    expect(ruleReads).toHaveLength(Math.ceil((CAP + PAST_CAP) / PAGE) + 1);
    expect(grantReads).toHaveLength(Math.ceil((PAST_CAP + LIVE_GRANTS + PAST_CAP) / PAGE) + 1);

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
    const reads = traceReads();

    expect(await production.sweepOrphanedRuleGrants()).toBe(0);

    // Every row fits one production page: one page each, and the empty read that ends it.
    expect(reads.sys_sharing_rule).toEqual([DECLARED_RULE_RECONCILE_PAGE, DECLARED_RULE_RECONCILE_PAGE]);
    expect(reads.sys_record_share).toEqual([DECLARED_RULE_RECONCILE_PAGE, DECLARED_RULE_RECONCILE_PAGE]);
  });
});
