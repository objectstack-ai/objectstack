// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [commit 3f64fe6c6] Every `sys_record_share` row carries `organization_id` — on a REAL
 * engine over a REAL driver, both write paths, plus the backfill and the
 * engine rule the ledger flip switches on.
 *
 * ## Why a real driver
 *
 * The service-level pins (`sharing-service.test.ts`) prove what `grant` puts on
 * the row. What they cannot prove is the chain a system write now crosses:
 * `sys_record_share` is `tenant-scoped` in the #13491 ledger, so
 * `Engine.resolveSystemInsertOrganization` (#8844) reads every organization-
 * less system insert on it — deriving on a `single` install, REFUSING on a
 * walled one — and `SqlDriver.applyTenantScope` decides which row the update
 * half's `tenantId` lands on. A double proves none of that. So these cases run
 * a real `SqlDriver` on better-sqlite3 `:memory:` behind a real `ObjectQL`,
 * the way `rule-criteria-org-scope.test.ts` does for the sweep's scope.
 *
 * ## The two organizations a grant can carry, stated side by side
 *
 * Ruled 2026-09-02: a rule-materialised grant carries the RULE's organization,
 * a direct grant the RECORD's. `deal_p1` is an organization-less record. Under
 * the platform-global rule its grant carries nothing (the record's). No walled
 * org-A sweep reaches it: since 18.x the driver's scope carries no `IS NULL`
 * arm (ADR-0131 D1, D14), so the v17 case in which the org-A rule's grant on
 * it carried ORG_A no longer arises.
 *
 * ## The P4 measurement, pinned
 *
 * Flipping the ledger row ALONE does not repair the writer: on a walled
 * posture it turns every organization-less system insert into a loud
 * `ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED`. The last block pins both halves —
 * the refusal a bare insert now meets, and the repaired writer sailing through
 * it because it carries the organization.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';

import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { runSysRecordShareOrganizationBackfill } from './backfill-sys-record-share-organizations.js';

const OBJECT = 'os14484_deal';

const DEAL_FIELDS: Record<string, Record<string, unknown>> = {
  id: { type: 'text', name: 'id', label: 'Id', primary: true },
  stage: { type: 'text', name: 'stage', label: 'Stage' },
  owner_id: { type: 'text', name: 'owner_id', label: 'Owner' },
  organization_id: { type: 'text', name: 'organization_id', label: 'Org' },
};

const SHARE_FIELDS: Record<string, Record<string, unknown>> = {
  id: { type: 'text', name: 'id', label: 'Id', primary: true },
  organization_id: { type: 'text', name: 'organization_id', label: 'Org' },
  object_name: { type: 'text', name: 'object_name', label: 'Object' },
  record_id: { type: 'text', name: 'record_id', label: 'Record' },
  recipient_type: { type: 'text', name: 'recipient_type', label: 'Recipient type' },
  recipient_id: { type: 'text', name: 'recipient_id', label: 'Recipient' },
  access_level: { type: 'text', name: 'access_level', label: 'Access' },
  source: { type: 'text', name: 'source', label: 'Source' },
  source_id: { type: 'text', name: 'source_id', label: 'Source id' },
  grant_key: { type: 'text', name: 'grant_key', label: 'Grant key', internal: true },
  reason: { type: 'text', name: 'reason', label: 'Reason' },
  granted_by: { type: 'text', name: 'granted_by', label: 'Grantor' },
  created_at: { type: 'text', name: 'created_at', label: 'Created' },
  updated_at: { type: 'text', name: 'updated_at', label: 'Updated' },
};

const RULE_FIELDS: Record<string, Record<string, unknown>> = {
  id: { type: 'text', name: 'id', label: 'Id', primary: true },
  organization_id: { type: 'text', name: 'organization_id', label: 'Org' },
  name: { type: 'text', name: 'name', label: 'Name' },
  label: { type: 'text', name: 'label', label: 'Label' },
  description: { type: 'text', name: 'description', label: 'Description' },
  object_name: { type: 'text', name: 'object_name', label: 'Object' },
  criteria_json: { type: 'text', name: 'criteria_json', label: 'Criteria' },
  recipient_type: { type: 'text', name: 'recipient_type', label: 'Recipient type' },
  recipient_id: { type: 'text', name: 'recipient_id', label: 'Recipient' },
  access_level: { type: 'text', name: 'access_level', label: 'Access' },
  active: { type: 'boolean', name: 'active', label: 'Active' },
  managed_by: { type: 'text', name: 'managed_by', label: 'Managed by' },
  customized: { type: 'boolean', name: 'customized', label: 'Customized' },
  created_at: { type: 'text', name: 'created_at', label: 'Created' },
  updated_at: { type: 'text', name: 'updated_at', label: 'Updated' },
};

const ORG_FIELDS: Record<string, Record<string, unknown>> = {
  id: { type: 'text', name: 'id', label: 'Id', primary: true },
  name: { type: 'text', name: 'name', label: 'Name' },
};

/**
 * Return driver-created tables to a pre-18 store's shape, tenant column
 * nullable, through the driver's own drift apply door (`relax_not_null`).
 */
async function relaxTenantColumns(driver: SqlDriver, tables: readonly string[]): Promise<void> {
  for (const table of tables) {
    const op = { type: 'relax_not_null', table, column: 'organization_id' };
    const { applied } = await driver.applyMigrationEntries([
      { kind: 'nullability_mismatch', remoteName: table, table, column: 'organization_id', category: 'needs_confirm', op } as never,
    ]);
    if (applied.length !== 1) throw new Error(`relaxTenantColumns: ${table} was not relaxed`);
  }
}

const ORG_A = 'org_a';
const ORG_B = 'org_b';

const SYSTEM: ExecutionContext = { isSystem: true, positions: [], permissions: [] };

const ORG_A_ADMIN = {
  tenantId: ORG_A,
  positions: [],
  permissions: [],
  systemPermissions: ['manage_sharing'],
} as unknown as ExecutionContext;

interface ShareRow {
  id: string;
  record_id: string;
  organization_id: string | null;
}

interface Booted {
  driver: SqlDriver;
  ql: ObjectQL;
  sharing: SharingService;
  rules: SharingRuleService;
  /** Every `sys_record_share` row, read straight off the driver, keyed by record then id. */
  shares: () => Promise<ShareRow[]>;
}

const open: SqlDriver[] = [];

/**
 * The same five deals `rule-criteria-org-scope.test.ts` reasons about:
 *
 *   deal_a1  ORG_A   stage=won
 *   deal_a2  ORG_A   stage=lost
 *   deal_b1  ORG_B   stage=won
 *   deal_b2  ORG_B   stage=won
 *   deal_p1  (null)  stage=won   <- organization-less; the discriminating record
 */
async function boot(posture?: 'single' | 'isolated' | 'group', organizations: readonly string[] = []): Promise<Booted> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  open.push(driver);

  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  if (posture) ql.setTenancyPostureProvider(() => posture);
  ql.registerObject({ name: OBJECT, label: 'Deal', sharingModel: 'private', fields: DEAL_FIELDS } as never);
  ql.registerObject({ name: 'sys_record_share', label: 'Record Share', isSystem: true, fields: SHARE_FIELDS } as never);
  ql.registerObject({ name: 'sys_sharing_rule', label: 'Sharing Rule', isSystem: true, fields: RULE_FIELDS } as never);
  // `sys_organization` is what the engine's #8844 rule COUNTS on a `single`
  // install (`probeInstallOrganizations`: 0 ⇒ nothing to stamp, 1 ⇒ derived,
  // several ⇒ refused as ambiguous). Absent by default — the fixture's
  // `no-organization-yet` reading the earlier blocks rely on — and provisioned
  // only for the cases that need the install to hold several.
  if (organizations.length > 0) {
    // The real `sys_organization` carries no tenant column of its own.
    ql.registerObject({ name: 'sys_organization', label: 'Organization', isSystem: true, systemFields: { tenant: false }, fields: ORG_FIELDS } as never);
  }
  await driver.initObjects([
    { name: OBJECT, fields: DEAL_FIELDS } as never,
    { name: 'sys_record_share', fields: SHARE_FIELDS } as never,
    { name: 'sys_sharing_rule', fields: RULE_FIELDS } as never,
    ...(organizations.length > 0 ? [{ name: 'sys_organization', fields: ORG_FIELDS } as never] : []),
  ]);
  // `deal_p1` and its organization-less grants exist only on a store built
  // before 18.x, whose tenant columns are nullable (ADR-0131 D1 makes a fresh
  // one NOT NULL): the fixture is that store.
  await relaxTenantColumns(driver, [OBJECT, 'sys_record_share', 'sys_sharing_rule']);
  for (const id of organizations) await driver.create('sys_organization', { id, name: id } as never);

  // Seeded through the driver: the fixture is the DATA at rest.
  await driver.create(OBJECT, { id: 'deal_a1', stage: 'won', owner_id: 'u_a', organization_id: ORG_A } as never);
  await driver.create(OBJECT, { id: 'deal_a2', stage: 'lost', owner_id: 'u_a', organization_id: ORG_A } as never);
  await driver.create(OBJECT, { id: 'deal_b1', stage: 'won', owner_id: 'u_b', organization_id: ORG_B } as never);
  await driver.create(OBJECT, { id: 'deal_b2', stage: 'won', owner_id: 'u_b', organization_id: ORG_B } as never);
  await driver.create(OBJECT, { id: 'deal_p1', stage: 'won', owner_id: 'u_p' } as never);

  const sharing = new SharingService({ engine: ql as never });
  const rules = new SharingRuleService({ engine: ql as never, sharing });

  return {
    driver,
    ql,
    sharing,
    rules,
    shares: async () => {
      const rows = await driver.find('sys_record_share', {} as never);
      return rows
        .map((r: any) => ({ id: String(r.id), record_id: String(r.record_id), organization_id: r.organization_id ?? null }))
        .sort((a, b) => a.record_id.localeCompare(b.record_id) || a.id.localeCompare(b.id));
    },
  };
}

afterEach(async () => {
  while (open.length) await open.pop()?.disconnect?.();
});

const WON = { stage: 'won' };
const byRecord = (rows: ShareRow[]) => Object.fromEntries(rows.map((r) => [r.record_id, r.organization_id]));

describe("[#14484] a rule-materialised grant carries the RULE's organization", () => {
  it("an ORG-STAMPED rule's grants all carry ORG_A, and its walled sweep does not reach the organization-less record", async () => {
    // [ADR-0131 D8] `isolated`: the sweep's organization scope is the wall's,
    // and under `single` there is none to keep ORG_B's won deals out.
    const { rules, shares } = await boot('isolated');
    const rule = await rules.defineRule(
      { name: 'os14484_org_a_won', label: 'ORG_A won', object: OBJECT, criteria: WON, recipientType: 'user', recipientId: 'u_a', accessLevel: 'read' } as never,
      ORG_A_ADMIN,
    );
    expect(rule.organization_id).toBe(ORG_A);

    await rules.evaluateRule(rule.id, ORG_A_ADMIN);
    const rows = await shares();

    // `deal_p1` carries no organization, and NULL is not an owner (ADR-0131 D1,
    // D14): the sweep's scope is the organization equality, with no `IS NULL`
    // arm, so it never matches here and gets no grant.
    expect(byRecord(rows)).toEqual({ deal_a1: ORG_A });
    expect(rows.every((r) => r.organization_id === ORG_A)).toBe(true);
  });

  it("a PLATFORM-GLOBAL rule carries none, so each grant belongs where its RECORD does", async () => {
    const { rules, shares } = await boot();
    const rule = await rules.defineRule(
      { name: 'os14484_platform_won', label: 'Platform won', object: OBJECT, criteria: WON, recipientType: 'user', recipientId: 'u_plat', accessLevel: 'read' } as never,
      SYSTEM,
    );
    expect(rule.organization_id).toBeNull();

    await rules.evaluateRule(rule.id, SYSTEM);

    // Record by record. `deal_p1` stays NULL: nothing to derive from, and on a
    // `single` install with no organization yet the engine has nothing to
    // stamp either (#8844 'no-organization-yet').
    expect(byRecord(await shares())).toEqual({ deal_a1: ORG_A, deal_b1: ORG_B, deal_b2: ORG_B, deal_p1: null });
  });

  it('the per-record hook pass stamps the same way as the whole-rule pass', async () => {
    const { rules, shares } = await boot();
    await rules.defineRule(
      { name: 'os14484_org_a_won_hook', label: 'ORG_A won', object: OBJECT, criteria: WON, recipientType: 'user', recipientId: 'u_a', accessLevel: 'read' } as never,
      ORG_A_ADMIN,
    );
    await rules.evaluateAllForRecord(OBJECT, 'deal_a1', SYSTEM);
    expect(byRecord(await shares())).toEqual({ deal_a1: ORG_A });
  });
});

describe("[#14484] a direct grant carries the RECORD's organization", () => {
  it("an owner sharing their record stamps the record's organization, whatever the caller carries", async () => {
    const { sharing, shares } = await boot();
    // The caller threads NO organization at all — the only place ORG_A can
    // come from is the record.
    await sharing.grant({ object: OBJECT, recordId: 'deal_a1', recipientId: 'u_x' }, { userId: 'u_a' } as never);
    expect(byRecord(await shares())).toEqual({ deal_a1: ORG_A });
  });

  it("an organization-less record falls back to the acting session's organization", async () => {
    const { sharing, shares } = await boot();
    // `deal_p1` is reachable to an ORG_B session under `single`, where the
    // driver carries no organization scope (ADR-0131 D8); the record has
    // nothing to give, the session does.
    await sharing.grant(
      { object: OBJECT, recordId: 'deal_p1', recipientId: 'u_x' },
      { userId: 'u_p', tenantId: ORG_B } as never,
    );
    expect(byRecord(await shares())).toEqual({ deal_p1: ORG_B });
  });

  it('the update half stamps a pre-repair NULL row in place', async () => {
    const { driver, sharing, shares } = await boot();
    await driver.create('sys_record_share', {
      id: 'shr_legacy', object_name: OBJECT, record_id: 'deal_a1', recipient_type: 'user', recipient_id: 'u_x',
      access_level: 'read', source: 'manual', created_at: '2026-01-01T00:00:00Z',
    } as never);
    expect(byRecord(await shares())).toEqual({ deal_a1: null });

    const r = await sharing.grant(
      { object: OBJECT, recordId: 'deal_a1', recipientId: 'u_x', accessLevel: 'edit' },
      { userId: 'u_a' } as never,
    );
    expect(r.id).toBe('shr_legacy');
    const rows = await shares();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.organization_id).toBe(ORG_A);
  });
});

describe('[#14484] the backfill on a real driver — derived from the record, orphans left NULL and counted', () => {
  it('stamps every row that references a live organization-scoped record, twice is a no-op', async () => {
    const { driver, ql, shares } = await boot();
    const legacy = (id: string, record: string) => ({
      id, object_name: OBJECT, record_id: record, recipient_type: 'user', recipient_id: 'u_x',
      access_level: 'read', source: 'manual', created_at: '2026-01-01T00:00:00Z',
    });
    await driver.create('sys_record_share', legacy('shr_a1', 'deal_a1') as never);
    await driver.create('sys_record_share', legacy('shr_b1', 'deal_b1') as never);
    await driver.create('sys_record_share', legacy('shr_gone', 'deal_gone') as never);
    await driver.create('sys_record_share', legacy('shr_p1', 'deal_p1') as never);

    const warn = vi.fn();
    const first = await runSysRecordShareOrganizationBackfill(ql as never, { dryRun: false, logger: { warn } });
    expect(first.scanned).toBe(4);
    expect(first.written).toBe(2);
    expect(first.residue).toMatchObject({ recordNotFound: 1, recordHasNoOrganization: 1 });
    expect(first.totals).toMatchObject({ orphans: 1, residualNull: 2 });
    // The orphan count is LOGGED, as the ruling asks, and the row is NOT deleted.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/1 grant row\(s\) reference a record that no longer exists/);

    const rows = await shares();
    expect(rows.map((r) => [r.id, r.organization_id])).toEqual([
      ['shr_a1', ORG_A],
      ['shr_b1', ORG_B],
      ['shr_gone', null],
      ['shr_p1', null],
    ]);

    // Idempotent: the repaired rows no longer match `IS NULL`; the residue is re-reported, not re-written.
    const second = await runSysRecordShareOrganizationBackfill(ql as never, { dryRun: false });
    expect(second).toMatchObject({ scanned: 2, planned: 0, written: 0 });
    expect(second.totals.orphans).toBe(1);
  });
});

describe('[#14484] the ledger flip alone would REFUSE walled-posture grants — the repaired writer carries through it', () => {
  it.each(['isolated', 'group'] as const)(
    '%s posture: a bare system insert with no organization is refused loudly',
    async (posture) => {
      const { ql, shares } = await boot(posture);
      await expect(
        ql.insert(
          'sys_record_share',
          { id: 'shr_bare', object_name: OBJECT, record_id: 'deal_a1', recipient_type: 'user', recipient_id: 'u_x', access_level: 'read', source: 'manual' },
          { context: SYSTEM } as never,
        ),
      ).rejects.toMatchObject({ code: 'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED', status: 500 });
      expect(await shares()).toEqual([]);
    },
  );

  it.each(['isolated', 'group'] as const)(
    "%s posture: the rule evaluator's grant carries the rule's organization and is NOT refused",
    async (posture) => {
      const { sharing, shares } = await boot(posture);
      await sharing.grant(
        { object: OBJECT, recordId: 'deal_a1', recipientId: 'u_x', source: 'rule', sourceId: 'rule_1' },
        { ...SYSTEM, tenantId: ORG_A } as never,
      );
      expect(byRecord(await shares())).toEqual({ deal_a1: ORG_A });
    },
  );

  it("isolated posture: an owner's direct grant carries the record's organization and is NOT refused", async () => {
    const { sharing, shares } = await boot('isolated');
    await sharing.grant(
      { object: OBJECT, recordId: 'deal_a1', recipientId: 'u_x' },
      { userId: 'u_a', tenantId: ORG_A } as never,
    );
    expect(byRecord(await shares())).toEqual({ deal_a1: ORG_A });
  });
});

describe("[#14484] a record read that FAILS never stamps the acting session's organization (2026-09-02 review, BLOCKING 1)", () => {
  /**
   * Fail ONLY the organization read — the one `SharingService.recordOrganization`
   * projects to the tenant column. Every other engine call stays real: the
   * pre-flight's visibility read (caller context, `fields: ['id']`) and owner
   * read (`['id', 'owner_id']`), the `sys_record_share` upsert lookup, and
   * the engine's own `sys_organization` probe.
   */
  function failOrganizationRead(ql: ObjectQL): () => number {
    let failed = 0;
    const original = ql.find.bind(ql);
    vi.spyOn(ql, 'find').mockImplementation((async (object: string, options?: any) => {
      if (object === OBJECT && Array.isArray(options?.fields) && options.fields.includes('organization_id')) {
        failed += 1;
        throw new Error('simulated driver outage');
      }
      return original(object, options);
    }) as never);
    return () => failed;
  }

  // Which sessions can reach a record in ANOTHER organization at all — the
  // precondition for a wrong stamp — is decided before the stamp, by the
  // pre-flight's visibility read under the CALLER's context
  // (`assertCanManageShares` → `isRecordVisible`), which the driver scopes to
  // `organization_id = :active` whenever the context carries an organization
  // under a wall. So a plain `{ userId, tenantId: ORG_B }` session never sees
  // `deal_a1` (ORG_A) on any posture, `single` included — measured: the first
  // spelling of these pins died there with `NOT_FOUND`. Two shapes DO reach it:
  //
  //   `group`, a multi-member owner active in ORG_B: the engine threads the
  //   membership set (`accessible_org_ids` → `DriverOptions.tenantIds`), so the
  //   record is visible while the ACTIVE organization is the sibling's — the
  //   review's scenario, and the one where the session's organization is the
  //   wrong answer. Before the fix this call wrote the row into ORG_B.
  //
  //   `single` holding several organizations, a session carrying NO active
  //   organization: unscoped, so the record is visible. Nothing can be stamped
  //   wrongly here, but the failed read still has to end in the engine's
  //   ambiguity refusal rather than a NULL row.
  //
  // `isolated` cannot: a session there has exactly one organization.

  const GROUP_MEMBER_ACTIVE_IN_B = {
    userId: 'u_a',
    tenantId: ORG_B,
    accessible_org_ids: [ORG_A, ORG_B],
  } as unknown as ExecutionContext;
  const NO_ACTIVE_ORGANIZATION = { userId: 'u_a' } as unknown as ExecutionContext;

  it('group posture, owner active in the sibling organization: refused loudly — never written into ORG_B', async () => {
    const { ql, sharing, shares } = await boot('group');
    const failures = failOrganizationRead(ql);
    await expect(
      sharing.grant({ object: OBJECT, recordId: 'deal_a1', recipientId: 'u_x' }, GROUP_MEMBER_ACTIVE_IN_B),
    ).rejects.toMatchObject({ code: 'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED', status: 500 });
    expect(failures()).toBe(1);
    expect(await shares()).toEqual([]);
  });

  it("CONTROL: the same session with the read WORKING carries the record's ORG_A — the refusal above is the failed read's, not the posture's", async () => {
    const { sharing, shares } = await boot('group');
    await sharing.grant({ object: OBJECT, recordId: 'deal_a1', recipientId: 'u_x' }, GROUP_MEMBER_ACTIVE_IN_B);
    expect(byRecord(await shares())).toEqual({ deal_a1: ORG_A });
  });

  it('single posture holding ORG_A and ORG_B, no active organization: refused as ambiguous — never a NULL row', async () => {
    const { ql, sharing, shares } = await boot('single', [ORG_A, ORG_B]);
    const failures = failOrganizationRead(ql);
    await expect(
      sharing.grant({ object: OBJECT, recordId: 'deal_a1', recipientId: 'u_x' }, NO_ACTIVE_ORGANIZATION),
    ).rejects.toMatchObject({ code: 'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED', status: 500 });
    expect(failures()).toBe(1);
    expect(await shares()).toEqual([]);
  });

  it("CONTROL: the same call with the read WORKING carries the record's ORG_A on the two-organization install", async () => {
    const { sharing, shares } = await boot('single', [ORG_A, ORG_B]);
    await sharing.grant({ object: OBJECT, recordId: 'deal_a1', recipientId: 'u_x' }, NO_ACTIVE_ORGANIZATION);
    expect(byRecord(await shares())).toEqual({ deal_a1: ORG_A });
  });
});

describe('[#14484] the scoped UPDATE half cannot reach a row stamped with a DIFFERENT organization — measured: a loud RECORD_NOT_FOUND, not a silent no-op (2026-09-02 review, §5 note 3)', () => {
  // [ADR-0131 D8] Under a wall: the update half's scope is the wall's verdict,
  // so these cases boot `isolated`; under `single` there is no scope (the
  // re-home case below).
  //
  // `SqlDriver.applyTenantScope` scopes the update half to
  // `organization_id = ?`: a row carrying ANOTHER organization is not
  // reachable — the wall, not a defect — and since 18.x neither is a row with
  // none (ADR-0131 D1, D14). The review's note 3 read the consequence as a
  // SILENT no-op (`grant` returning `{ ...row, ...patch }`, `reconcile`
  // counting `updated += 1`). Measured on the real engine, it is not: the
  // engine's update reports the unreachable row as `RECORD_NOT_FOUND` (404),
  // `grant` throws it, and a reconcile pass that meets it ABORTS there — the
  // grants written before it stay, the ones after it and the pass's stale-row
  // revocations do not happen (`evaluateRule` has no per-grant catch;
  // `evaluateAllRulesForObject` catches per RULE and logs). Loud beats a
  // wrong count, so the behaviour stands; these pins hold the measured shape
  // so the next reader does not inherit the note's reading. Reachable through
  // a grant that names a record another organization's grant OF THE SAME RULE
  // already holds: the upsert key carries a rule grant's `source_id`, and a
  // declared rule served under a wall is one projection per organization, all
  // carrying the rule's name as that id. An organization-less record that two
  // organizations' rules both matched was the other road in; no walled sweep
  // reaches such a record any more, so each pass completes (pinned below).

  const allShares = async (driver: SqlDriver) => (await driver.find('sys_record_share', {} as never)) as any[];
  const brief = (rows: any[]) => Object.fromEntries(
    rows.map((r) => [r.record_id, { organization_id: r.organization_id ?? null, access_level: r.access_level, source_id: r.source_id ?? null }]),
  );

  it("grant: throws RECORD_NOT_FOUND (404); the stored row keeps the other organization's stamp, level and source", async () => {
    const { driver, sharing } = await boot('isolated');
    await driver.create('sys_record_share', {
      id: 'shr_org_a', object_name: OBJECT, record_id: 'deal_p1', recipient_type: 'user', recipient_id: 'u_x',
      access_level: 'read', source: 'rule', source_id: 'declared_rule', organization_id: ORG_A, created_at: '2026-01-01T00:00:00Z',
    } as never);

    await expect(
      sharing.grant(
        { object: OBJECT, recordId: 'deal_p1', recipientId: 'u_x', accessLevel: 'edit', source: 'rule', sourceId: 'declared_rule' },
        { ...SYSTEM, tenantId: ORG_B } as never,
      ),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404, object: 'sys_record_share' });

    const rows = await allShares(driver);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'shr_org_a', access_level: 'read', organization_id: ORG_A, source_id: 'declared_rule' });
  });

  it("reconcile: two organizations' rules no longer meet on an organization-less record — neither walled sweep reaches it, so the second pass completes", async () => {
    const { driver, rules, shares } = await boot('isolated');
    const ruleA = await rules.defineRule(
      { name: 'os14484_note3_a', label: 'ORG_A won', object: OBJECT, criteria: WON, recipientType: 'user', recipientId: 'u_x', accessLevel: 'read' } as never,
      ORG_A_ADMIN,
    );
    await rules.evaluateRule(ruleA.id, ORG_A_ADMIN);
    expect(byRecord(await shares())).toEqual({ deal_a1: ORG_A });

    const ORG_B_ADMIN = { ...ORG_A_ADMIN, tenantId: ORG_B } as unknown as ExecutionContext;
    const ruleB = await rules.defineRule(
      { name: 'os14484_note3_b', label: 'ORG_B won', object: OBJECT, criteria: WON, recipientType: 'user', recipientId: 'u_x', accessLevel: 'edit' } as never,
      ORG_B_ADMIN,
    );
    // A stale rule-B row on a record the rule does not match (`deal_a2` is
    // `lost`): a completed pass revokes it. It is the witness that the pass
    // reached its revoke loop.
    await driver.create('sys_record_share', {
      id: 'shr_stale_b', object_name: OBJECT, record_id: 'deal_a2', recipient_type: 'user', recipient_id: 'u_x',
      access_level: 'edit', source: 'rule', source_id: ruleB.id, organization_id: ORG_B, created_at: '2026-01-01T00:00:00Z',
    } as never);

    // [ADR-0131 D1, D14] The ORG_B sweep matches deal_b1 and deal_b2 only: the
    // driver's scope carries no `IS NULL` arm, so `deal_p1` — where the v17
    // reading made both rules meet, and the second pass died on the first's
    // row — is reached by neither.
    await rules.evaluateRule(ruleB.id, ORG_B_ADMIN);

    expect(brief(await allShares(driver))).toEqual({
      deal_a1: { organization_id: ORG_A, access_level: 'read', source_id: ruleA.id },
      deal_b1: { organization_id: ORG_B, access_level: 'edit', source_id: ruleB.id },
      deal_b2: { organization_id: ORG_B, access_level: 'edit', source_id: ruleB.id },
    });
  });

  it("reconcile under `single`: a record re-homed after a platform-global rule granted it — no wall, so the next pass reaches its row and completes", async () => {
    // [ADR-0131 D8] This case used to abort here with RECORD_NOT_FOUND: the
    // engine scoped the update half to the re-homed record's ORG_B even on a
    // `single` install, where no organization wall exists. The driver's scope
    // is now the wall's verdict — `none` under `single` — so the pass reaches
    // the ORG_A-stamped row like every other. (The platform-global rule cannot
    // be defined under a walled posture at all: its organization-less system
    // insert is refused, ADR-0131 D9 — so the walled abort has no twin here.)
    const { driver, rules } = await boot();
    const define = (accessLevel: 'read' | 'edit') => rules.defineRule(
      { name: 'os14484_note3_rehome', label: 'Platform won', object: OBJECT, criteria: WON, recipientType: 'user', recipientId: 'u_x', accessLevel } as never,
      SYSTEM,
    );
    const rule = await define('read');
    await rules.evaluateRule(rule.id, SYSTEM);
    expect(brief(await allShares(driver))).toEqual({
      deal_a1: { organization_id: ORG_A, access_level: 'read', source_id: rule.id },
      deal_b1: { organization_id: ORG_B, access_level: 'read', source_id: rule.id },
      deal_b2: { organization_id: ORG_B, access_level: 'read', source_id: rule.id },
      deal_p1: { organization_id: null, access_level: 'read', source_id: rule.id },
    });

    // The record moves to ORG_B; its grant row still says ORG_A (the
    // organization the record was in when the platform-global rule stamped it).
    await driver.update(OBJECT, 'deal_a1', { organization_id: ORG_B });
    await define('edit');
    await expect(rules.evaluateRule(rule.id, SYSTEM)).resolves.toMatchObject({ grantsUpdated: 4, grantsCreated: 0 });
    expect(brief(await allShares(driver))).toEqual({
      // The direct-grant rule (the RECORD's organization) carries the row
      // along with its re-homed record.
      deal_a1: { organization_id: ORG_B, access_level: 'edit', source_id: rule.id },
      deal_b1: { organization_id: ORG_B, access_level: 'edit', source_id: rule.id },
      deal_b2: { organization_id: ORG_B, access_level: 'edit', source_id: rule.id },
      deal_p1: { organization_id: null, access_level: 'edit', source_id: rule.id },
    });
  });
});
