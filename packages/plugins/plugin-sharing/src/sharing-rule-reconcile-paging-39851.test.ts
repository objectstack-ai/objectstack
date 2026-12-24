// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule's whole-rule pass sees EVERY record it matches, and a read
 * that does not answer in full revokes nothing.
 *
 * ## The defect
 *
 * `SharingRuleService.findMatchingRecords`, the criteria read behind every
 * whole-rule pass (`evaluateRule`, the object re-grant, the per-user
 * membership pass), was one engine read capped at 5,000 rows. Its answer is
 * diffed against the rule's materialised grants, so a rule matching more than
 * 5,000 records in one organization had the grants on the rest revoked, or
 * never written, with no warning. A read that failed was answered as "matches
 * nothing" outside the declared-rule backfill, which revoked every grant.
 *
 * ## What is pinned
 *
 * - every one of more matching records than a capped read returns keeps its
 *   grant (none is revoked) and every one that lacks a grant gets it, for a
 *   rule-wide recipient and for a `field` recipient (the criteria read's two
 *   callers), and for the per-user membership pass;
 * - the read is paged: more pages than the cap holds, every read asking for
 *   exactly the service's page;
 * - a page an `afterFind` hook shortens does not end the read;
 * - [#39893] nor does a page it empties: the engine's `count` corroborates an
 *   empty page and the read goes on past the hidden rows, ends when every
 *   remaining row is hidden, and rejects when the count fails or the hidden
 *   run is wider than `KEYSET_HIDDEN_RUN_MAX_PAGES` pages; an engine with no
 *   `count` ends on the first empty page;
 * - the grant read and purge page through every grant, so a rule with many
 *   grants is reconciled in full;
 * - a page that fails part-way rejects the pass, revokes nothing on the
 *   strength of it and says so;
 * - the production page size is unchanged: a service built without the seam
 *   reads at `DECLARED_RULE_RECONCILE_PAGE`, which is 1,000.
 *
 * ## Why a few hundred rows, on a real driver
 *
 * The defect was a read capped at 5,000 rows, and a fixture past that cap,
 * seeded again for each case, held the file over 10 s of CI wall. The service
 * reads through the keyset pager at whatever page size it is built with
 * (`keysetPageSize`, the test seam), so here it pages at {@link PAGE} rows and
 * the fixture passes a stand-in cap of {@link CAP} rows: five pages, the
 * ratio the old cap had to the production page. What is under test is that
 * the read keeps going past a full read's worth of rows, every page of them,
 * and that does not depend on where the page boundary sits; a read capped
 * again, at any size, is caught by the read limits and by the records past
 * the cap. The seeding goes through the driver's `bulkCreate`, and each case
 * asserts on a pass that writes only a few grants, all of them past the cap:
 * every grant the pass writes is a sharing-service write of its own. Cases
 * that are not about paging (a refused or failing criteria) boot {@link FEW}
 * records instead. A real
 * `SqlDriver` behind a real `ObjectQL` answers the keyset read (`$gt` on
 * `id`, ordered by `id`) the way production does, which a fake would have to
 * imitate.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';

import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import {
  DECLARED_RULE_RECONCILE_PAGE,
  KEYSET_HIDDEN_RUN_MAX_PAGES,
  isConfirmedCriteriaRefusal,
  reconcileDeclaredRuleAcrossOrganizations,
} from './declared-rule-reconcile.js';

const OBJECT = 'os39851_deal';
const ORG = 'org_39851';
const RECIPIENT = 'usr_39851_team';
const OWNER = 'usr_39851_owner';
/** Rows per keyset page, set through the service's test seam. */
const PAGE = 20;
/** The stand-in cap: five pages, as the old 5,000-row cap was five production pages. */
const CAP = PAGE * 5;
/** Past the cap by more than two pages. */
const MATCHES = CAP + 50;
/** Matching records booted by the cases that are not about paging. */
const FEW = 100;
/** Records the rule's criteria do not match, in the same organization. */
const NON_MATCHES = 40;
const SYSTEM: ExecutionContext = { isSystem: true, positions: [], permissions: [] };

const DEAL_FIELDS: Record<string, Record<string, unknown>> = {
  id: { type: 'text', name: 'id', label: 'Id', primary: true },
  stage: { type: 'text', name: 'stage', label: 'Stage' },
  amount: { type: 'number', name: 'amount', label: 'Amount' },
  owner_id: { type: 'lookup', name: 'owner_id', label: 'Owner', reference: 'sys_user' },
  organization_id: { type: 'text', name: 'organization_id', label: 'Org' },
};

const SHARE_FIELDS: Record<string, Record<string, unknown>> = Object.fromEntries(
  ['organization_id', 'object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level', 'source', 'source_id', 'grant_key',
    'reason', 'granted_by']
    .map((name) => [name, { type: 'text', name, label: name }]),
);
SHARE_FIELDS.id = { type: 'text', name: 'id', label: 'Id', primary: true };

const RULE_FIELDS: Record<string, Record<string, unknown>> = Object.fromEntries(
  ['organization_id', 'name', 'label', 'description', 'object_name', 'criteria_json', 'recipient_type', 'recipient_id',
    'access_level', 'managed_by']
    .map((name) => [name, { type: 'text', name, label: name }]),
);
RULE_FIELDS.id = { type: 'text', name: 'id', label: 'Id', primary: true };
RULE_FIELDS.active = { type: 'boolean', name: 'active', label: 'Active' };
RULE_FIELDS.customized = { type: 'boolean', name: 'customized', label: 'Customized' };

const dealId = (i: number) => `deal_${String(i).padStart(5, '0')}`;
const matchingIds = Array.from({ length: MATCHES }, (_, i) => dealId(i));
/**
 * The matching records past the old cap that hold no grant before the pass:
 * one in every 5, spread over the pages past the cap. A capped read never
 * sees them, so the pass grants them only when it reads every page.
 */
const MISSING_PAST_CAP = new Set(Array.from({ length: (MATCHES - CAP) / 5 }, (_, i) => dealId(CAP + 2 + i * 5)));

const open: SqlDriver[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (open.length) await open.pop()?.disconnect?.();
});

async function bulk(driver: SqlDriver, object: string, rows: Record<string, unknown>[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 200) await driver.bulkCreate(object, rows.slice(i, i + 200));
}

async function boot(
  recipient: 'user' | 'field',
  criteria: Record<string, unknown> = { stage: 'won' },
  dealFields: Record<string, Record<string, unknown>> = DEAL_FIELDS,
  /** Matching records to seed: {@link MATCHES} for a paging case, {@link FEW} otherwise. */
  matches: number = MATCHES,
  /** The service's keyset page: the seam's {@link PAGE}, or `null` for the production default (the seam unset). */
  keysetPageSize: number | null = PAGE,
) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => 'isolated');
  ql.registerObject({ name: OBJECT, label: 'Deal', sharingModel: 'private', fields: dealFields } as never);
  ql.registerObject({ name: 'sys_record_share', label: 'Record Share', isSystem: true, fields: SHARE_FIELDS } as never);
  ql.registerObject({ name: 'sys_sharing_rule', label: 'Sharing Rule', isSystem: true, fields: RULE_FIELDS } as never);
  await driver.initObjects([
    { name: OBJECT, fields: dealFields } as never,
    { name: 'sys_record_share', fields: SHARE_FIELDS } as never,
    { name: 'sys_sharing_rule', fields: RULE_FIELDS } as never,
  ]);

  // Matching and non-matching rows interleaved in id order, so a page
  // boundary never coincides with the criteria's boundary.
  const deals: Record<string, unknown>[] = matchingIds.slice(0, matches).map((id) => ({ id, stage: 'won', owner_id: OWNER, organization_id: ORG }));
  for (let i = 0; i < NON_MATCHES; i++) {
    deals.push({ id: `${dealId(i * 4)}_lost`, stage: 'lost', owner_id: OWNER, organization_id: ORG });
  }
  await bulk(driver, OBJECT, deals);

  const now = '2026-01-01T00:00:00Z';
  const ruleId = `srule_39851_${recipient}`;
  await driver.create('sys_sharing_rule', {
    id: ruleId,
    organization_id: ORG,
    name: `os39851_${recipient}`,
    label: 'Won deals',
    object_name: OBJECT,
    criteria_json: JSON.stringify(criteria),
    recipient_type: recipient,
    recipient_id: recipient === 'user' ? RECIPIENT : 'owner_id',
    access_level: 'read',
    active: true,
    managed_by: 'admin',
    customized: false,
    created_at: now,
    updated_at: now,
  } as never);

  const warn = vi.fn();
  const error = vi.fn();
  const sharing = new SharingService({ engine: ql as never });
  const rules = new SharingRuleService({
    engine: ql as never, sharing, keysetPageSize: keysetPageSize ?? undefined, logger: { warn, info: vi.fn(), error } as never,
  });
  const rule = (await rules.getRule(ruleId, SYSTEM))!;
  const grantee = recipient === 'user' ? RECIPIENT : OWNER;

  return {
    ql,
    sharing,
    driver,
    rules,
    rule,
    warn,
    error,
    /** Grants of the rule already materialised, on the first `count` matching records but those in `except`. */
    seedGrants: (count: number, except: ReadonlySet<string> = new Set()) =>
      bulk(driver, 'sys_record_share', matchingIds.slice(0, count).flatMap((recordId, i) => except.has(recordId) ? [] : [{
        id: `shr_39851_${i}`,
        organization_id: ORG,
        object_name: OBJECT,
        record_id: recordId,
        recipient_type: 'user',
        recipient_id: grantee,
        access_level: 'read',
        source: 'rule',
        source_id: ruleId,
        created_at: now,
      }])),
    /** One more grant of the rule; its id sorts after every grant {@link seedGrants} writes. */
    seedGrant: (key: string, recordId: string, recipientId: string) =>
      driver.create('sys_record_share', {
        id: `shr_39851_z_${key}`,
        organization_id: ORG,
        object_name: OBJECT,
        record_id: recordId,
        recipient_type: 'user',
        recipient_id: recipientId,
        access_level: 'read',
        source: 'rule',
        source_id: ruleId,
        created_at: now,
      } as never),
    /** The ids of every grant of the rule, whoever holds it. */
    grantIds: async (): Promise<string[]> => {
      const rows = (await driver.find('sys_record_share', { where: { source_id: ruleId } } as never)) as any[];
      return rows.map((r) => String(r.id)).sort();
    },
    /** The records holding a grant of the rule for its recipient, sorted. */
    granted: async (): Promise<string[]> => {
      const rows = (await driver.find('sys_record_share', { where: { source_id: ruleId, recipient_id: grantee } } as never)) as any[];
      return rows.map((r) => String(r.record_id)).sort();
    },
    /**
     * Every engine read of the rule's object, as its `limit`: `sweep` walks the
     * records the rule matches, `named` asks about the records one page of its
     * grants names.
     */
    traceCriteriaReads: () => {
      const reads = { sweep: [] as unknown[], named: [] as unknown[] };
      const find = ql.find.bind(ql);
      vi.spyOn(ql, 'find').mockImplementation((async (object: string, options: any) => {
        if (object === OBJECT) (JSON.stringify(options?.filter).includes('"id":{"$in"') ? reads.named : reads.sweep).push(options?.limit);
        return find(object, options);
      }) as never);
      return reads;
    },
    /** The `n`th read of the rule's object (1-based) fails with a driver error, or with `fault`. */
    failCriteriaRead: (n: number, fault: () => Error = () => new Error('SQLITE_IOERR: disk I/O error')) => {
      let reads = 0;
      const find = ql.find.bind(ql);
      vi.spyOn(ql, 'find').mockImplementation((async (object: string, options: any) => {
        if (object === OBJECT && ++reads === n) throw fault();
        return find(object, options);
      }) as never);
    },
  };
}

describe('a sharing rule matching more records in one organization than a capped read returns', () => {
  it('evaluateRule keeps the grant on every matching record: none past the cap is revoked', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    const reads = h.traceCriteriaReads();

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: MATCHES, grantsRevoked: 0, grantsCreated: 0 });
    expect(await h.granted()).toEqual(matchingIds);
    // Paged: more pages than the cap holds, each read asking for one page, each page once.
    expect(reads.sweep.length).toBeGreaterThan(CAP / PAGE);
    expect([...reads.sweep, ...reads.named].every((limit) => limit === PAGE)).toBe(true);
    expect(reads.sweep).toHaveLength(Math.ceil(MATCHES / PAGE) + 1);
    // One read for each page of grants, of the records that page names.
    expect(reads.named).toHaveLength(Math.ceil(MATCHES / PAGE));
  });

  it('evaluateRule grants every matching record past the cap that holds no grant yet', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES, MISSING_PAST_CAP);

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: MATCHES, grantsCreated: MISSING_PAST_CAP.size, grantsRevoked: 0 });
    expect(await h.granted()).toEqual(matchingIds);
  });

  it('a `field` rule reads every matching row too: its owner keeps every grant and gains the missing ones', async () => {
    const h = await boot('field');
    await h.seedGrants(MATCHES, MISSING_PAST_CAP);

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: MATCHES, grantsCreated: MISSING_PAST_CAP.size, grantsRevoked: 0 });
    expect(await h.granted()).toEqual(matchingIds);
  });

  it('the per-user membership pass keeps the user\'s grant on every matching record', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);

    const pass = await h.rules.reconcileRuleForUser(h.rule, RECIPIENT);

    expect(pass).toMatchObject({ matchedRecords: MATCHES, grantsRevoked: 0, grantsCreated: 0 });
    expect(await h.granted()).toEqual(matchingIds);
  });
});

describe('the production page size', () => {
  it('a service built without the seam reads the criteria at DECLARED_RULE_RECONCILE_PAGE, which is 1,000 rows', async () => {
    expect(DECLARED_RULE_RECONCILE_PAGE).toBe(1000);
    const h = await boot('user', { stage: 'won' }, DEAL_FIELDS, FEW, null);
    await h.seedGrants(FEW);
    const reads = h.traceCriteriaReads();

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: FEW, grantsRevoked: 0, grantsCreated: 0 });
    // Every matching record fits one production page: that page, and the empty read that ends it.
    expect(reads.sweep).toEqual([DECLARED_RULE_RECONCILE_PAGE, DECLARED_RULE_RECONCILE_PAGE]);
    expect(reads.named).toEqual([DECLARED_RULE_RECONCILE_PAGE]);
  });
});

describe('a page an `afterFind` hook shortens is not the last page', () => {
  it('evaluateRule keeps reading past it: only the record the hook hides loses its grant', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    // An app-authored hook that hides one record on every read of the object,
    // system reads included: the first page of the criteria read comes back
    // one row short of the page size although seven more pages follow it.
    const hidden = dealId(10);
    h.ql.registerHook('afterFind', (async (ctx: any) => {
      ctx.result = (ctx.result as Array<Record<string, unknown>>).filter((row) => row.id !== hidden);
    }) as never, { object: OBJECT });
    const reads = h.traceCriteriaReads();

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: MATCHES - 1, grantsRevoked: 1, grantsCreated: 0 });
    expect(await h.granted()).toEqual(matchingIds.filter((id) => id !== hidden));
    // Eight pages of rows and the empty read that ends the read.
    expect(reads.sweep.length).toBe(Math.ceil(MATCHES / PAGE) + 1);
  });
});

describe('[#39893] a page an `afterFind` hook empties is not the last page either', () => {
  /** An app-authored hook that hides `hidden` on every read of the object, system reads included. */
  function hide(h: Awaited<ReturnType<typeof boot>>, hidden: ReadonlySet<string>): void {
    h.ql.registerHook('afterFind', (async (ctx: any) => {
      ctx.result = (ctx.result as Array<Record<string, unknown>>).filter((row) => !hidden.has(String(row.id)));
    }) as never, { object: OBJECT });
  }

  it('evaluateRule reads on past two whole pages the hook hides: only the hidden records lose their grants', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    // The third and fourth pages of the criteria read, every row of them: the
    // third read comes back empty although three more pages of matches follow.
    const hidden = new Set(matchingIds.slice(PAGE * 2, PAGE * 4));
    hide(h, hidden);
    const reads = h.traceCriteriaReads();

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: MATCHES - hidden.size, grantsRevoked: hidden.size, grantsCreated: 0 });
    expect(await h.granted()).toEqual(matchingIds.filter((id) => !hidden.has(id)));
    // The emptied page is read again from the same cursor at twice the limit,
    // twice, until a read returns rows; the pages after it read at one page.
    expect(reads.sweep).toEqual([PAGE, PAGE, PAGE, PAGE * 2, PAGE * 4, PAGE, PAGE, PAGE]);
  });

  it('evaluateRule ends when the hook hides every remaining row: the widened read stops at the count', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    const hidden = new Set(matchingIds.slice(CAP));
    hide(h, hidden);
    const reads = h.traceCriteriaReads();

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: CAP, grantsRevoked: hidden.size, grantsCreated: 0 });
    expect(await h.granted()).toEqual(matchingIds.slice(0, CAP));
    // Never a read past the rows the count saw past the cursor.
    expect(reads.sweep).toEqual([PAGE, PAGE, PAGE, PAGE, PAGE, PAGE, PAGE * 2, hidden.size]);
  });

  describe('the widened re-read stops at KEYSET_HIDDEN_RUN_MAX_PAGES pages', () => {
    // A small page, so the widest re-read fits inside the fixture: four pages
    // read, then the hidden run starts at the fifth.
    const SMALL = 5;
    const WIDEST = SMALL * KEYSET_HIDDEN_RUN_MAX_PAGES;
    const START = SMALL * 4;

    it('fits the fixture', () => {
      expect(START + WIDEST).toBeLessThan(MATCHES);
    });

    it('a hidden run the widest re-read reaches past: the read goes on (positive control)', async () => {
      const h = await boot('user', { stage: 'won' }, DEAL_FIELDS, MATCHES, SMALL);
      await h.seedGrants(MATCHES);
      const hidden = new Set(matchingIds.slice(START, START + WIDEST - SMALL));
      hide(h, hidden);
      const reads = h.traceCriteriaReads();

      const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

      expect(pass).toMatchObject({ matchedRecords: MATCHES - hidden.size, grantsRevoked: hidden.size, grantsCreated: 0 });
      expect(await h.granted()).toEqual(matchingIds.filter((id) => !hidden.has(id)));
      expect(Math.max(...(reads.sweep as number[]))).toBe(WIDEST);
    });

    it('a hidden run wider than the widest re-read: the pass is refused, only the hidden records lose their grants, the object and cursor are said', async () => {
      const h = await boot('user', { stage: 'won' }, DEAL_FIELDS, MATCHES, SMALL);
      await h.seedGrants(MATCHES);
      const hidden = new Set(matchingIds.slice(START, START + WIDEST));
      hide(h, hidden);
      const reads = h.traceCriteriaReads();

      await expect(h.rules.evaluateRule(h.rule.id, SYSTEM)).rejects.toThrow(`rather than read wider than ${KEYSET_HIDDEN_RUN_MAX_PAGES} pages`);

      // The grants are judged a page at a time, by reads that name their
      // records, so a hidden record is told there whatever the run's width.
      expect(await h.granted()).toEqual(matchingIds.filter((id) => !hidden.has(id)));
      expect(Math.max(...(reads.sweep as number[]))).toBe(WIDEST);
      expect(h.warn).toHaveBeenCalledWith(
        expect.stringContaining('criteria read failed'),
        expect.objectContaining({ error: expect.stringMatching(new RegExp(`'${OBJECT}' after id '${dealId(START - 1)}'`)) }),
      );
    });
  });

  it('a count that fails rejects the pass and nothing is revoked on the strength of the empty page', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    hide(h, new Set(matchingIds));
    vi.spyOn(h.ql, 'count').mockRejectedValue(new Error('SQLITE_IOERR: disk I/O error'));

    await expect(h.rules.evaluateRule(h.rule.id, SYSTEM)).rejects.toThrow(/SQLITE_IOERR/);

    expect(await h.granted()).toEqual(matchingIds);
  });

  it('an engine with no `count` ends on the first empty page, as before', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    hide(h, new Set(matchingIds.slice(PAGE * 2, PAGE * 3)));
    (h.ql as unknown as { count: undefined }).count = undefined;
    // A fresh service, so its ports are built against the count-less engine.
    const rules = new SharingRuleService({ engine: h.ql as never, sharing: h.sharing, keysetPageSize: PAGE });
    const reads = h.traceCriteriaReads();

    const pass = await rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: PAGE * 2 });
    expect(reads.sweep).toEqual([PAGE, PAGE, PAGE]);
  });
});

describe('the rule\'s grants are read page by page, every page', () => {
  // More grants than one page, and the grant under test sorts after all of
  // them, so it is on the last page of the grant read.
  const NOT_MATCHING = `${dealId(0)}_lost`;

  it('evaluateRule reconciles every page of the rule\'s grants', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    await h.seedGrant('last', NOT_MATCHING, RECIPIENT);

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: MATCHES, grantsRevoked: 1, grantsCreated: 0 });
    expect(await h.granted()).toEqual(matchingIds);
  });

  it('the per-user membership pass reconciles every page of the user\'s grants', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    await h.seedGrant('last', NOT_MATCHING, RECIPIENT);

    const pass = await h.rules.reconcileRuleForUser(h.rule, RECIPIENT);

    expect(pass).toMatchObject({ matchedRecords: MATCHES, grantsRevoked: 1, grantsCreated: 0 });
    expect(await h.granted()).toEqual(matchingIds);
  });

  it('the recipient-axis pass reads every page of the rule\'s grants', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    const former = 'usr_39851_former';
    await h.seedGrant('last', dealId(1), former);

    expect(await h.rules.revokeRuleGrantsForRetiredRecipients(h.rule)).toBe(1);

    expect((await h.grantIds()).some((id) => id === 'shr_39851_z_last')).toBe(false);
    expect(await h.granted()).toEqual(matchingIds);
  });

  it('revoking the rule\'s grants pages until a read comes back empty', async () => {
    const h = await boot('user');
    await h.seedGrants(PAGE + PAGE / 2);
    // What is under test is the purge's paging, not the per-grant revoke: each
    // revoke is a straight delete of the row, so the case stays fast.
    const revoked: string[] = [];
    vi.spyOn(h.sharing, 'revoke').mockImplementation((async (id: string) => {
      revoked.push(id);
      await h.driver.delete('sys_record_share', id);
    }) as never);

    expect(await h.rules.revokeRuleGrants(h.rule.id)).toBe(PAGE + PAGE / 2);
    expect(new Set(revoked).size).toBe(PAGE + PAGE / 2);

    expect(await h.grantIds()).toEqual([]);
  });
});

describe('a criteria the engine refuses with a declared client error matches nothing', () => {
  const GRANTED = 30;

  it('a criteria naming a field the object lacks: evaluateRule revokes the rule\'s grants and reports it once', async () => {
    const h = await boot('user', { ghost_column: 'won' }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);
    await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: 0, grantsRevoked: GRANTED, grantsCreated: 0 });
    expect(await h.granted()).toEqual([]);
    const reported = h.error.mock.calls.filter(([message]) => /criteria the engine refuses/.test(String(message)));
    expect(reported).toHaveLength(1);
    expect(reported[0][1]).toMatchObject({ rule: h.rule.name, code: expect.stringMatching(/^INVALID_(FIELD|FILTER)$/) });
  });

  it('a criteria whose comparand the field\'s declared type cannot hold: evaluateRule revokes the rule\'s grants', async () => {
    const h = await boot('user', { amount: 'not a number' }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: 0, grantsRevoked: GRANTED, grantsCreated: 0 });
    expect(await h.granted()).toEqual([]);
    expect(h.error.mock.calls.filter(([message]) => /criteria the engine refuses/.test(String(message)))).toHaveLength(1);
  });

  it('a criteria aiming a text operator at a number field: evaluateRule revokes the rule\'s grants', async () => {
    const h = await boot('user', { amount: { $startsWith: '1' } }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: 0, grantsRevoked: GRANTED, grantsCreated: 0 });
    expect(await h.granted()).toEqual([]);
    expect(h.error.mock.calls.filter(([message]) => /criteria the engine refuses/.test(String(message)))).toHaveLength(1);
  });

  it('a criteria filtering on a formula field: evaluateRule revokes the rule\'s grants', async () => {
    const fields = { ...DEAL_FIELDS, doubled: { type: 'formula', name: 'doubled', label: 'Doubled', expression: 'amount * 2', returnType: 'number' } };
    const h = await boot('user', { $or: [{ stage: 'won' }, { doubled: { $gt: 10 } }] }, fields, FEW);
    await h.seedGrants(GRANTED);

    const pass = await h.rules.evaluateRule(h.rule.id, SYSTEM);

    expect(pass).toMatchObject({ matchedRecords: 0, grantsRevoked: GRANTED, grantsCreated: 0 });
    expect(await h.granted()).toEqual([]);
    const reported = h.error.mock.calls.filter(([message]) => /criteria the engine refuses/.test(String(message)));
    expect(reported).toHaveLength(1);
    expect(reported[0][1]).toMatchObject({ rule: h.rule.name, code: 'INVALID_FIELD' });
  });

  it('a criteria only the driver refuses is not confirmed: evaluateRule rejects and nothing is revoked', async () => {
    const h = await boot('user', { stage: { $regexx: 'won' } }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);

    await expect(h.rules.evaluateRule(h.rule.id, SYSTEM)).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });

    expect(await h.granted()).toEqual(matchingIds.slice(0, GRANTED));
    expect(h.error).not.toHaveBeenCalled();
  });

  it('the per-user membership pass revokes the user\'s grants on the same refusal', async () => {
    const h = await boot('user', { ghost_column: 'won' }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);

    const pass = await h.rules.reconcileRuleForUser(h.rule, RECIPIENT);

    expect(pass).toMatchObject({ matchedRecords: 0, grantsRevoked: GRANTED });
    expect(await h.granted()).toEqual([]);
  });

  it('a refusal code on criteria whose fields the object registers is not confirmed: nothing is revoked', async () => {
    const h = await boot('user', { stage: 'won' }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);
    h.failCriteriaRead(1, () => Object.assign(new Error('the filter is refused'), { code: 'INVALID_FILTER', status: 400 }));

    await expect(h.rules.evaluateRule(h.rule.id, SYSTEM)).rejects.toThrow(/the filter is refused/);

    expect(await h.granted()).toEqual(matchingIds.slice(0, GRANTED));
    expect(h.error).not.toHaveBeenCalled();
  });

  it('a refusal code without the client-error status is not confirmed either: nothing is revoked', async () => {
    const h = await boot('user', { ghost_column: 'won' }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);
    h.failCriteriaRead(1, () => Object.assign(new Error('the filter is refused'), { code: 'INVALID_FIELD', status: 500 }));

    await expect(h.rules.reconcileRuleForUser(h.rule, RECIPIENT)).rejects.toThrow(/the filter is refused/);

    expect(await h.granted()).toEqual(matchingIds.slice(0, GRANTED));
  });

  it('any other coded failure is an outage: nothing is revoked', async () => {
    const h = await boot('user', { stage: 'won' }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);
    h.failCriteriaRead(1, () => Object.assign(new Error('statement timeout'), { code: 'ETIMEDOUT', status: 503 }));

    await expect(h.rules.evaluateRule(h.rule.id, SYSTEM)).rejects.toThrow(/statement timeout/);

    expect(await h.granted()).toEqual(matchingIds.slice(0, GRANTED));
    expect(h.error).not.toHaveBeenCalled();
  });
});

describe('the declared-rule pass across organizations splits a criteria read failure the same way', () => {
  const ORG_B = 'org_39851_b';
  const GRANTED = 20;

  /** One declared rule served in two organizations, run through the paged pass over the real engine. */
  async function acrossOrganizations(criteria: Record<string, unknown>, fault?: () => Error) {
    const h = await boot('user', { stage: 'won' }, DEAL_FIELDS, FEW);
    await h.seedGrants(GRANTED);
    const projection = (organization: string) => ({
      ...h.rule,
      id: 'srule_39851_declared',
      name: 'os39851_declared',
      criteria,
      organization_id: organization,
    });
    await h.driver.bulkCreate('sys_record_share', Array.from({ length: GRANTED }, (_, i) => ({
      id: `shr_39851_d_${String(i).padStart(3, '0')}`,
      organization_id: i % 2 === 0 ? ORG : ORG_B,
      object_name: OBJECT,
      record_id: matchingIds[i],
      recipient_type: 'user',
      recipient_id: RECIPIENT,
      access_level: 'read',
      source: 'rule',
      source_id: 'srule_39851_declared',
    })));
    if (fault) h.failCriteriaRead(1, fault);
    const reported = vi.fn();
    const revoked: string[] = [];
    const run = () => reconcileDeclaredRuleAcrossOrganizations({
      find: (object, options) => h.ql.find(object, { ...options, context: SYSTEM } as never),
      getSchema: (object) => h.ql.getSchema(object),
      isInert: () => false,
      recipientsOnRow: () => [],
      expandRecipient: async () => [RECIPIENT],
      grant: async () => 'granted',
      revoke: async (id) => { revoked.push(id); await h.driver.delete('sys_record_share', id); },
      warn: () => {},
      reportCriteriaRefused: reported,
    }, [projection(ORG), projection(ORG_B)] as never);
    const left = async () =>
      ((await h.driver.find('sys_record_share', { where: { source_id: 'srule_39851_declared' } } as never)) as unknown[]).length;
    return { run, reported, revoked, left };
  }

  it('a criteria naming a field the object lacks: every grant of the rule is revoked, in both organizations', async () => {
    const t = await acrossOrganizations({ ghost_column: 'won' });

    const pass = await t.run();

    expect(pass).toMatchObject({ grantsRevoked: GRANTED, grantsCreated: 0 });
    expect(await t.left()).toBe(0);
    expect(t.reported).toHaveBeenCalledTimes(1);
  });

  it('a criteria whose comparand the field\'s declared type cannot hold: every grant is revoked, in both organizations', async () => {
    const t = await acrossOrganizations({ $or: [{ stage: 'won' }, { amount: { $in: [1, 'not a number'] } }] });

    const pass = await t.run();

    expect(pass).toMatchObject({ grantsRevoked: GRANTED, grantsCreated: 0 });
    expect(await t.left()).toBe(0);
    expect(t.reported).toHaveBeenCalledTimes(1);
  });

  it('a criteria with a dotted path past a relationship: every grant is revoked, in both organizations', async () => {
    const t = await acrossOrganizations({ $or: [{ stage: 'won' }, { 'owner_id.name': 'x' }] });

    const pass = await t.run();

    expect(pass).toMatchObject({ grantsRevoked: GRANTED, grantsCreated: 0 });
    expect(await t.left()).toBe(0);
    expect(t.reported).toHaveBeenCalledTimes(1);
  });

  it('an unconfirmed refusal code rejects the pass and revokes nothing', async () => {
    const t = await acrossOrganizations(
      { stage: 'won' },
      () => Object.assign(new Error('the filter is refused'), { code: 'INVALID_FILTER', status: 400 }),
    );

    await expect(t.run()).rejects.toThrow(/the filter is refused/);

    expect(t.revoked).toEqual([]);
    expect(await t.left()).toBe(GRANTED);
    expect(t.reported).not.toHaveBeenCalled();
  });
});

describe('a criteria read that fails part-way revokes nothing', () => {
  it('evaluateRule rejects with the read error, every grant stays, and the failure is reported', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    h.failCriteriaRead(3);

    await expect(h.rules.evaluateRule(h.rule.id, SYSTEM)).rejects.toThrow(/SQLITE_IOERR/);

    expect(await h.granted()).toEqual(matchingIds);
    const reported = h.warn.mock.calls.find(([message]) => /criteria read failed/.test(String(message)));
    expect(reported?.[0]).toMatch(/revoked nothing/);
    expect(reported?.[1]).toMatchObject({ rule: h.rule.name, error: expect.stringContaining('SQLITE_IOERR') });
  });

  it('the per-user membership pass rejects too, and the user keeps every grant', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    h.failCriteriaRead(2);

    await expect(h.rules.reconcileRuleForUser(h.rule, RECIPIENT)).rejects.toThrow(/SQLITE_IOERR/);

    expect(await h.granted()).toEqual(matchingIds);
  });

  it('a first read that fails is never "matches nothing": no grant is revoked', async () => {
    const h = await boot('user');
    await h.seedGrants(MATCHES);
    h.failCriteriaRead(1);

    await expect(h.rules.evaluateRule(h.rule.id, SYSTEM)).rejects.toThrow(/SQLITE_IOERR/);

    expect(await h.granted()).toEqual(matchingIds);
  });
});

describe('the confirmation predicate reads names only where a condition names a field', () => {
  const refused = Object.assign(new Error('refused'), { code: 'INVALID_FILTER', status: 400 });
  const schema = { fields: DEAL_FIELDS };

  it('a key inside an operator\'s comparand is not read as a field name', () => {
    expect(isConfirmedCriteriaRefusal(refused, schema, { stage: 'won', $where: { not_a_field: 1 } }, [])).toBe(false);
    expect(isConfirmedCriteriaRefusal(refused, schema, { stage: { $eq: { $field: 'not_a_field' } } }, [])).toBe(false);
  });

  it('a field named under a combinator is still read', () => {
    expect(isConfirmedCriteriaRefusal(refused, schema, { $and: [{ stage: 'won' }, { $or: [{ ghost_column: 1 }] }] }, [])).toBe(true);
    expect(isConfirmedCriteriaRefusal(refused, schema, { $not: { ghost_column: 1 } }, [])).toBe(true);
  });

  it('an empty field map confirms nothing, the same as no field map', () => {
    expect(isConfirmedCriteriaRefusal(refused, { fields: {} }, { ghost_column: 'won' }, [])).toBe(false);
    expect(isConfirmedCriteriaRefusal(refused, undefined, { ghost_column: 'won' }, [])).toBe(false);
    expect(isConfirmedCriteriaRefusal(refused, schema, { ghost_column: 'won' }, [])).toBe(true);
  });
});

describe('the service confirms a refusal only where the engine refuses the same criteria', () => {
  const FIELDS: Record<string, Record<string, unknown>> = {
    ...DEAL_FIELDS,
    closed: { type: 'boolean', name: 'closed', label: 'Closed' },
    close_date: { type: 'date', name: 'close_date', label: 'Close date' },
    doubled: { type: 'formula', name: 'doubled', label: 'Doubled', expression: 'amount * 2', returnType: 'number' },
  };
  const refused = Object.assign(new Error('refused'), { code: 'INVALID_FILTER', status: 400 });

  // confirms: the service's verdict. judge: the engine's no-execution verdict
  // (judgeFilter). runs: whether the engine's read answers rather than refuses.
  const TABLE: Array<{ name: string; criteria: Record<string, unknown>; confirms: boolean; judge: boolean; runs: boolean }> = [
    { name: 'a non-numeric string against a number field', criteria: { amount: 'abc' }, confirms: true, judge: false, runs: false },
    { name: 'a non-numeric list member against a number field', criteria: { amount: { $in: [1, 'abc'] } }, confirms: true, judge: false, runs: false },
    { name: 'a non-boolean string against a boolean field', criteria: { closed: 'yes' }, confirms: true, judge: false, runs: false },
    { name: 'a plain object where a scalar comparand belongs', criteria: { amount: { $gt: { a: 1 } } }, confirms: true, judge: false, runs: false },
    { name: 'a non-list comparand for a list operator', criteria: { stage: { $in: 'won' } }, confirms: true, judge: false, runs: false },
    { name: 'a refused comparand under a combinator', criteria: { $or: [{ stage: 'won' }, { $not: { amount: 'abc' } }] }, confirms: true, judge: false, runs: false },
    // A temporal comparand: the engine refuses it before execution, but no pure spec check judges it.
    { name: 'a date field compared with a non-date', criteria: { close_date: { $gt: 'not-a-date' } }, confirms: false, judge: false, runs: false },
    // The dotted-head check: flipped from unconfirmed once the re-check applies it.
    { name: 'a dotted path past a relationship', criteria: { 'owner_id.nope': 'x' }, confirms: true, judge: false, runs: false },
    // The text-operator declared-type check.
    { name: 'a text operator against a number field', criteria: { $and: [{ stage: 'won' }, { amount: { $contains: '1' } }] }, confirms: true, judge: false, runs: false },
    // The virtual-field check: an undotted filter on a field with no stored column.
    { name: 'a filter on a formula field', criteria: { $or: [{ stage: 'won' }, { doubled: { $gt: 10 } }] }, confirms: true, judge: false, runs: false },
    { name: 'an operator outside the protocol', criteria: { stage: { $regexx: 'w' } }, confirms: false, judge: true, runs: false },
    { name: 'a bare field reference', criteria: { stage: { $field: 'owner_id' } }, confirms: false, judge: true, runs: false },
    { name: 'a numeric string against a number field', criteria: { amount: '12' }, confirms: false, judge: true, runs: true },
    { name: 'a field reference as a comparand', criteria: { stage: { $eq: { $field: 'owner_id' } } }, confirms: false, judge: true, runs: true },
    { name: 'a plain criteria', criteria: { stage: 'won', closed: true }, confirms: false, judge: true, runs: true },
  ];

  it.each(TABLE)('$name', async ({ criteria, confirms, judge, runs }) => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    open.push(driver);
    const ql = new ObjectQL();
    ql.registerDriver(driver as never, true);
    await ql.init();
    ql.registerObject({ name: OBJECT, label: 'Deal', fields: FIELDS } as never);
    await driver.initObjects([{ name: OBJECT, fields: FIELDS } as never]);

    const confirmed = isConfirmedCriteriaRefusal(refused, ql.getSchema(OBJECT), criteria, ['id']);
    const judged = ql.judgeFilter(OBJECT, criteria as never, { context: SYSTEM });
    const read = await ql.find(OBJECT, { where: criteria, fields: ['id'], context: SYSTEM } as never).then(
      () => null,
      (err: { code?: string; status?: number }) => ({ code: err.code, status: err.status }),
    );

    expect({ confirms: confirmed, judge: judged.ok, runs: read === null }).toEqual({ confirms, judge, runs });
    // Never confirmed where the engine answers, and every confirmation is the
    // engine's own pre-execution refusal, with the envelope the read raises.
    if (confirmed) expect(judged).toMatchObject({ ok: false, code: read?.code, status: 400 });
    if (!runs) expect(read).toMatchObject({ code: expect.stringMatching(/^INVALID_(FILTER|FIELD)$/), status: 400 });
  });
});
