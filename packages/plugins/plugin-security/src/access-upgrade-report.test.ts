// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §6 wall 3] The access-class upgrade comparison and its boot
 * report — pins per access type (permission set, position, sharing rule,
 * capability), each under `single` (the administrator is told) and walled (the
 * operator alone), each beside a CONTROL in which the upgrade left the
 * customer's choice intact and nothing is raised.
 *
 * The engine is an in-memory double of the two reads the report makes (`find`
 * by equality, `getObject`); the catalog is a double of the security catalog
 * read. Both are the module's declared seams. The plugin's own wiring, on a
 * real engine, is pinned in `access-upgrade-report.wiring.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appAccessSideOf, classifyAccessUpgradeAdjustments, readAccessAdjustmentRows, resetPlatformAdminEmailMemo,
  type AccessAdjustmentFinding, type SecurityCatalogEntry, type SecurityCatalogReader,
} from '@objectstack/core';
import {
  ACCESS_UPGRADE_TOPIC,
  accessUpgradeDedupKey,
  collectAccessUpgradeFindings,
  criteriaFields,
  reportAccessUpgrade,
  type AccessUpgradeNotifier,
  type AccessUpgradeRecordReader,
  type AccessUpgradeReport,
  type DeclaredRuleLike,
  ACCESS_UPGRADE_NOTICE_LISTED_LIMIT,
  accessUpgradeNotice,
  accessUpgradeSummary,
  accessAdjustmentSentence,
} from './access-upgrade-report.js';
import { ObjectKernel } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { SecurityTranslations } from './translations/index.js';
import { NotificationTextRenderer } from '@objectstack/service-messaging';
import { FileI18nAdapter } from '@objectstack/service-i18n';

const OWNER_ENV = 'OS_PLATFORM_OWNER_EMAIL';
const OPERATOR = 'operator@vendor.example';
const DEFAULT_ORG = 'org_default';
const VENDOR = 'com.acme.crm';

afterEach(() => {
  delete process.env[OWNER_ENV];
  resetPlatformAdminEmailMemo();
  vi.restoreAllMocks();
});

type Row = Record<string, unknown>;

/** The registry's objects: name → field names. */
const OBJECTS: Record<string, string[]> = {
  account: ['id', 'name', 'region', 'revenue', 'margin'],
  opportunity: ['id', 'name', 'stage', 'amount'],
  sys_metadata_activation: ['id', 'metadata_type', 'name', 'package_id', 'active'],
  sys_sharing_rule: ['id', 'name', 'organization_id', 'object_name', 'criteria_json'],
  sys_organization: ['id', 'slug'],
  sys_user_permission_set: ['id', 'user_id', 'permission_set', 'organization_id'],
};

interface Fake {
  tables: Record<string, Row[]>;
  objects: Record<string, string[]>;
  failOn?: string;
}

function fakeEngine(fake: Fake) {
  const getObject = (name: string) =>
    fake.objects[name] ? { name, fields: Object.fromEntries(fake.objects[name].map((f) => [f, { type: 'text' }])) } : undefined;
  return {
    // The engine registry, as the report reads it: no access adjustment rows here (item 6 is pinned below).
    registry: { getObject, listItems: () => [] },
    getObject,
    async find(object: string, options: Record<string, any>): Promise<Row[]> {
      if (fake.failOn === object) throw new Error(`${object} is unreachable`);
      const where = (options.where ?? {}) as Row;
      const rows = (fake.tables[object] ?? []).filter((row) =>
        Object.entries(where).every(([k, v]) => (v && typeof v === 'object' ? true : row[k] === v)));
      const offset = options.offset ?? 0;
      return rows.slice(offset, offset + (options.limit ?? rows.length));
    },
  };
}

type Entry = { type: 'position' | 'permission' | 'capability'; name: string; packageId?: string; definition: Record<string, unknown> };

function fakeCatalog(entries: Entry[], fail = false): SecurityCatalogReader {
  const asEntry = (e: Entry): SecurityCatalogEntry => ({
    type: e.type, name: e.name, source: 'registry', definition: { name: e.name, ...e.definition },
    ...(e.packageId ? { packageId: e.packageId } : {}),
  });
  return {
    async list(type) {
      if (fail) throw new Error('catalog reader failed');
      return entries.filter((e) => e.type === type).map(asEntry);
    },
    async resolve(type, name) {
      if (fail) throw new Error('catalog reader failed');
      const found = entries.find((e) => e.type === type && e.name === name);
      return found ? asEntry(found) : undefined;
    },
  };
}

const vendor = (type: Entry['type'], name: string, definition: Record<string, unknown> = {}): Entry =>
  ({ type, name, packageId: VENDOR, definition });
const customer = (type: Entry['type'], name: string, definition: Record<string, unknown> = {}): Entry =>
  ({ type, name, definition: { ...definition, _provenance: 'org' } });
const switchedOff = (metadata_type: string, name: string, package_id: string | null = VENDOR): Row =>
  ({ id: `act_${metadata_type}_${name}`, metadata_type, name, package_id, active: false });

/** A deployment: its ledger, rule rows, registry, and the people to tell. */
function deployment(opts: {
  ledger?: Row[];
  rules?: Row[];
  catalog?: Entry[];
  declared?: DeclaredRuleLike[] | null;
  objects?: Record<string, string[]>;
}) {
  const fake: Fake = {
    objects: { ...OBJECTS, ...(opts.objects ?? {}) },
    tables: {
      sys_metadata_activation: opts.ledger ?? [],
      sys_sharing_rule: opts.rules ?? [],
      sys_organization: [{ id: DEFAULT_ORG, slug: 'default' }],
      sys_user_permission_set: [
        { id: 'g_admin', user_id: 'usr_admin', permission_set: 'admin_full_access', organization_id: DEFAULT_ORG },
        { id: 'g_tenant_admin', user_id: 'usr_other', permission_set: 'admin_full_access', organization_id: 'org_other' },
      ],
    },
  };
  const engine = fakeEngine(fake);
  const catalog = fakeCatalog(opts.catalog ?? []);
  const sharingRules = opts.declared === null ? undefined : { listDeclaredRules: async () => opts.declared ?? [] };
  return { fake, engine, catalog, sharingRules };
}

const notifier = () => {
  const emit = vi.fn(async (_input: Parameters<AccessUpgradeNotifier['emit']>[0]) => ({ notificationId: 'n1' }));
  return { emit };
};
const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

/** Run the boot entry under a posture; the operator address is always configured. */
async function boot(d: ReturnType<typeof deployment>, posture: 'single' | 'walled', upgradeRecord?: AccessUpgradeRecordReader) {
  process.env[OWNER_ENV] = OPERATOR;
  resetPlatformAdminEmailMemo();
  const messaging = notifier();
  const log = logger();
  const out = await reportAccessUpgrade(d.engine, {
    catalog: d.catalog, sharingRules: d.sharingRules, messaging, walled: posture === 'walled', logger: log, upgradeRecord,
  });
  return { ...out, messaging, log };
}

/** What the people told were sent, or `undefined` for nobody. */
const told = (r: Awaited<ReturnType<typeof boot>>) => {
  const call = r.messaging.emit.mock.calls[0]?.[0];
  return call && { audience: [...call.audience], organizationId: call.organizationId, topic: call.topic, severity: call.severity };
};
const SINGLE_AUDIENCE = { audience: [OPERATOR, 'usr_admin'], organizationId: DEFAULT_ORG, topic: ACCESS_UPGRADE_TOPIC, severity: 'warning' };

/**
 * `single`: one notification to the administrator. Walled: no notification is
 * attempted (the family is organization-scoped, ADR-0131 D9); one line
 * addressed to the operator carries the finding set, and nothing reports a
 * delivery that failed.
 */
function expectRaised(r: Awaited<ReturnType<typeof boot>>, posture: 'single' | 'walled'): void {
  if (posture === 'single') {
    expect(r.delivery.outcome).toBe('notified');
    expect(told(r)).toEqual(SINGLE_AUDIENCE);
    return;
  }
  expect(r.messaging.emit).not.toHaveBeenCalled();
  expect(r.delivery).toMatchObject({ outcome: 'operator-log', recipients: [OPERATOR] });
  const line = r.log.error.mock.calls.find(([m]) => String(m).startsWith('[security] platform operator:'));
  expect(line?.[2]).toEqual({ findingSet: accessUpgradeDedupKey(r.report), operators: [OPERATOR] });
  expect(r.log.error.mock.calls.some(([m]) => String(m).includes('reached no administrator'))).toBe(false);
}

// ── The four access types ────────────────────────────────────────────────────

/** The acceptance: a set the customer switched off, renamed by the vendor, its own position binding the new name. */
const renamedSet = (renamed: boolean) => deployment({
  ledger: [switchedOff('permission', 'acme_sales_rep')],
  catalog: [
    vendor('permission', renamed ? 'acme_sales_representative' : 'acme_sales_rep', { objects: { account: { allowRead: true } } }),
    vendor('permission', 'acme_viewer', { objects: {} }),
    vendor('position', 'acme_sales_lead', { permissionSets: [renamed ? 'acme_sales_representative' : 'acme_sales_rep'] }),
  ],
});

describe('permission set: a switched-off set renamed by the vendor', () => {
  for (const posture of ['single', 'walled'] as const) {
    it(`${posture}: names the old name, the new name and the positions that bind it, and tells ${posture === 'single' ? 'the administrator' : 'the operator alone'}`, async () => {
      const r = await boot(renamedSet(true), posture);
      expect(r.report.reEnablements).toEqual([{
        type: 'permission', name: 'acme_sales_rep', packageId: VENDOR,
        candidates: [
          { name: 'acme_sales_representative', positions: ['acme_sales_lead'] },
          { name: 'acme_viewer', positions: [] },
        ],
      }]);
      expect(r.report.orphans).toEqual([{ type: 'permission', name: 'acme_sales_rep', packageId: VENDOR, switchedOff: true }]);
      expectRaised(r, posture);
    });

    it(`${posture} CONTROL: the switched-off name still ships — no finding, nobody told`, async () => {
      const r = await boot(renamedSet(false), posture);
      expect(r.report.orphans).toEqual([]);
      expect(r.report.reEnablements).toEqual([]);
      expect(r.delivery.outcome).toBe('clean');
      expect(r.messaging.emit).not.toHaveBeenCalled();
    });
  }

  it('a candidate a ledger row already covers is no candidate; a row with no package is an orphan, never a re-enablement', async () => {
    const d = deployment({
      ledger: [
        switchedOff('permission', 'acme_sales_rep'),
        switchedOff('permission', 'acme_viewer'),
        switchedOff('permission', 'env_gone', null),
      ],
      catalog: [vendor('permission', 'acme_viewer'), vendor('permission', 'acme_sales_representative')],
    });
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.reEnablements.map((r) => [r.name, r.candidates.map((c) => c.name)]))
      .toEqual([['acme_sales_rep', ['acme_sales_representative']]]);
    expect(report.orphans.map((o) => o.name)).toEqual(['acme_sales_rep', 'env_gone']);
  });

  it('a switched-ON orphan is a dead row: listed, never a re-enablement', async () => {
    const d = deployment({
      ledger: [{ ...switchedOff('permission', 'acme_old'), active: true }],
      catalog: [vendor('permission', 'acme_new')],
    });
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.orphans).toEqual([{ type: 'permission', name: 'acme_old', packageId: VENDOR, switchedOff: false }]);
    expect(report.reEnablements).toEqual([]);
  });
});

const renamedPosition = (renamed: boolean) => deployment({
  ledger: [switchedOff('position', 'acme_field_rep')],
  catalog: [vendor('position', renamed ? 'acme_field_representative' : 'acme_field_rep')],
});

describe('position: a switched-off position renamed by the vendor', () => {
  for (const posture of ['single', 'walled'] as const) {
    it(`${posture}: a suspected re-enablement with its candidate, raised to ${posture === 'single' ? 'the administrator' : 'the operator alone'}`, async () => {
      const r = await boot(renamedPosition(true), posture);
      expect(r.report.reEnablements).toEqual([{
        type: 'position', name: 'acme_field_rep', packageId: VENDOR,
        candidates: [{ name: 'acme_field_representative', positions: [] }],
      }]);
      expectRaised(r, posture);
    });

    it(`${posture} CONTROL: the position still ships — nothing raised`, async () => {
      const r = await boot(renamedPosition(false), posture);
      expect(r.delivery.outcome).toBe('clean');
      expect(r.messaging.emit).not.toHaveBeenCalled();
    });
  }
});

const sharingDeployment = (upgraded: boolean) => deployment({
  ledger: [switchedOff('sharing_rule', 'acme_share_west')],
  declared: [
    { name: upgraded ? 'acme_share_western_region' : 'acme_share_west', object: 'account', packageId: VENDOR },
    { name: 'acme_share_east', object: 'account', packageId: VENDOR },
  ],
  rules: [
    // The customer's clone of the switched-off rule, under its own name.
    { id: 'srule_1', name: 'west_custom', organization_id: DEFAULT_ORG, object_name: 'account',
      criteria_json: JSON.stringify(upgraded ? { region: 'west', territory: 'pacific' } : { region: 'west' }) },
    ...(upgraded ? [{ id: 'srule_2', name: 'acme_share_east', organization_id: 'org_b', object_name: 'account', criteria_json: '{"region":"east"}' }] : []),
  ],
});

describe('sharing rule: a switched-off rule renamed, a collision, and a clone naming a removed field', () => {
  for (const posture of ['single', 'walled'] as const) {
    it(`${posture}: all three are listed, per organization, and raised to ${posture === 'single' ? 'the administrator' : 'the operator alone'}`, async () => {
      // `territory` was a field the vendor removed from `account`.
      const r = await boot(sharingDeployment(true), posture);
      expect(r.report.reEnablements).toEqual([{
        type: 'sharing_rule', name: 'acme_share_west', packageId: VENDOR,
        // Suspected: the vendor ships two unswitched rules, so both are candidates.
        candidates: [
          { name: 'acme_share_east', positions: [] },
          { name: 'acme_share_western_region', positions: [] },
        ],
      }]);
      expect(r.report.collisions).toEqual([
        { rule: 'acme_share_east', packageId: VENDOR, rowId: 'srule_2', organizationId: 'org_b' },
      ]);
      expect(r.report.brokenReferences).toEqual([{
        type: 'sharing_rule', name: 'west_custom', rowId: 'srule_1', organizationId: DEFAULT_ORG,
        missing: [{ kind: 'field', name: 'account.territory' }],
      }]);
      expectRaised(r, posture);
    });

    it(`${posture} CONTROL: the rule still ships, no row takes a declared name, every criteria field exists — nothing raised`, async () => {
      const r = await boot(sharingDeployment(false), posture);
      expect(r.delivery.outcome).toBe('clean');
      expect(r.messaging.emit).not.toHaveBeenCalled();
    });
  }

  it('a rule row naming an object the registry lacks is reported by its object', async () => {
    const d = deployment({ rules: [{ id: 'srule_9', name: 'legacy', organization_id: null, object_name: 'acme_lead', criteria_json: '{"x":1}' }] });
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.brokenReferences).toEqual([{
      type: 'sharing_rule', name: 'legacy', rowId: 'srule_9', organizationId: null, missing: [{ kind: 'object', name: 'acme_lead' }],
    }]);
  });
});

const capabilityDeployment = (removed: boolean) => deployment({
  catalog: [
    // The vendor's set carried `acme_export` until the upgrade removed it.
    vendor('permission', 'acme_analyst', { objects: {}, systemPermissions: removed ? [] : ['acme_export'] }),
    vendor('capability', 'manage_users'),
    customer('permission', 'my_analyst', { objects: {}, systemPermissions: ['acme_export', 'manage_users'] }),
  ],
});

describe('capability: a customer set naming a capability the vendor removed', () => {
  for (const posture of ['single', 'walled'] as const) {
    it(`${posture}: the clone body's capability is reported, and raised to ${posture === 'single' ? 'the administrator' : 'the operator alone'}`, async () => {
      const r = await boot(capabilityDeployment(true), posture);
      expect(r.report.brokenReferences).toEqual([{
        type: 'permission', name: 'my_analyst', missing: [{ kind: 'capability', name: 'acme_export' }],
      }]);
      expectRaised(r, posture);
    });

    it(`${posture} CONTROL: a package-shipped set still carries it (ADR-0066 ⑨) — nothing raised`, async () => {
      const r = await boot(capabilityDeployment(false), posture);
      expect(r.delivery.outcome).toBe('clean');
      expect(r.messaging.emit).not.toHaveBeenCalled();
    });
  }
});

describe('clone bodies against the registry', () => {
  it('a customer set naming a removed object, a removed field, and lacking a field deny the vendor set gained', async () => {
    const d = deployment({
      catalog: [
        vendor('permission', 'acme_rep', {
          objects: { account: { allowRead: true, allowEdit: true } },
          fields: { 'account.margin': { readable: false }, 'account.revenue': { readable: true, editable: false } },
        }),
        customer('permission', 'my_rep', {
          objects: { account: { allowRead: true, allowEdit: true }, acme_quote: { allowRead: true } },
          fields: { 'account.territory': { readable: true }, 'opportunity.discount': { readable: false } },
        }),
        // Grants the object for read only: the edit deny does not reach it, the read deny does.
        customer('permission', 'my_reader', { objects: { account: { allowRead: true } }, fields: { 'account.margin': { readable: false } } }),
      ],
    });
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.brokenReferences).toEqual([{
      type: 'permission', name: 'my_rep',
      missing: [
        { kind: 'object', name: 'acme_quote' },
        { kind: 'field', name: 'account.territory' },
        { kind: 'field', name: 'opportunity.discount' },
      ],
    }]);
    expect(report.uncoveredDenies).toEqual([{
      managedSet: 'acme_rep', packageId: VENDOR, customerSet: 'my_rep', object: 'account',
      fields: [{ field: 'account.margin', denies: 'read' }, { field: 'account.revenue', denies: 'edit' }],
    }]);
  });

  it('CONTROL: a stack-declared set (no package, not authored here) and a matching clone are not judged', async () => {
    const d = deployment({
      catalog: [
        vendor('permission', 'acme_rep', { objects: { account: { allowRead: true } }, fields: { 'account.margin': { readable: false } } }),
        { type: 'permission', name: 'stack_set', definition: { objects: { ghost: { allowRead: true } } } },
        customer('permission', 'my_rep', { objects: { account: { allowRead: true } }, fields: { 'account.margin': { readable: false } } }),
      ],
    });
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.brokenReferences).toEqual([]);
    expect(report.uncoveredDenies).toEqual([]);
  });
});

// ── A read that did not happen ───────────────────────────────────────────────

describe('fail closed: an unread answer is never "resolves nowhere"', () => {
  it('a catalog read that throws stops the report: no finding, nobody told, one warning', async () => {
    const d = renamedSet(true);
    process.env[OWNER_ENV] = OPERATOR;
    const messaging = notifier();
    const log = logger();
    const r = await reportAccessUpgrade(d.engine, { catalog: fakeCatalog([], true), messaging, walled: false, logger: log, sharingRules: d.sharingRules });
    expect(r.report).toMatchObject({ stopped: 'catalog-unreadable', orphans: [], reEnablements: [] });
    expect(r.delivery.outcome).toBe('stopped');
    expect(messaging.emit).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('a ledger scan that throws stops the report', async () => {
    const d = renamedSet(true);
    d.fake.failOn = 'sys_metadata_activation';
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report).toMatchObject({ stopped: 'scan-unreadable', stoppedReading: 'sys_metadata_activation', orphans: [] });
  });

  it('a declared sharing-rule read that throws stops the report', async () => {
    const d = sharingDeployment(true);
    const report = await collectAccessUpgradeFindings(d.engine, {
      catalog: d.catalog, sharingRules: { listDeclaredRules: async () => { throw new Error('registry unreachable'); } },
    });
    expect(report).toMatchObject({ stopped: 'sharing-unreadable', reEnablements: [], collisions: [] });
  });

  it('no sharing service: no sharing_rule row is judged an orphan, and the absence is named', async () => {
    const d = deployment({ ledger: [switchedOff('sharing_rule', 'acme_share_west')], declared: null });
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.orphans).toEqual([]);
    expect(report.collisions).toEqual([]);
    expect(report.absent).toEqual(['sharingRules']);
  });

  it('no ledger object: the absence is named and nothing is judged from it', async () => {
    const d = renamedSet(true);
    delete d.fake.objects.sys_metadata_activation;
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.absent).toEqual(['sys_metadata_activation']);
    expect(report.orphans).toEqual([]);
  });
});

// ── Delivery ─────────────────────────────────────────────────────────────────

describe('delivery: once per distinct finding set, and loud when it reaches nobody', () => {
  it('the dedup key is stable for one finding set and moves with it', async () => {
    const a = await collectAccessUpgradeFindings(renamedSet(true).engine, renamedSet(true));
    const b = await collectAccessUpgradeFindings(renamedSet(true).engine, renamedSet(true));
    const c = await collectAccessUpgradeFindings(renamedPosition(true).engine, renamedPosition(true));
    expect(accessUpgradeDedupKey(a)).toBe(accessUpgradeDedupKey(b));
    expect(accessUpgradeDedupKey(a)).not.toBe(accessUpgradeDedupKey(c));
    expect(accessUpgradeDedupKey(a).startsWith(`${ACCESS_UPGRADE_TOPIC}:`)).toBe(true);
  });

  it('the notification carries the findings and the dedup key', async () => {
    const r = await boot(renamedSet(true), 'single');
    const call = r.messaging.emit.mock.calls[0][0];
    expect(call.dedupKey).toBe(accessUpgradeDedupKey(r.report));
    expect((call.payload.findings as any).reEnablements[0].name).toBe('acme_sales_rep');
    expect(call.payload.counts).toEqual({
      reEnablements: 1, orphans: 1, collisions: 0, brokenReferences: 0, uncoveredDenies: 0, agentCeilingClamps: 0,
    });
  });

  it('single, no messaging service: the log says the findings reached nobody, with the fix for that cause', async () => {
    const d = renamedSet(true);
    const log = logger();
    const r = await reportAccessUpgrade(d.engine, { catalog: d.catalog, walled: false, logger: log });
    expect(r.delivery).toMatchObject({ outcome: 'undelivered', reason: 'this composition has no messaging service' });
    const line = log.error.mock.calls.find(([m]) => String(m).includes('reached no administrator'));
    expect(String(line?.[0])).toContain('Fix: compose the messaging service.');
    // The digest rides a field name the kernel logger does not redact as a secret ("key").
    expect(line?.[2]).toEqual({ findingSet: accessUpgradeDedupKey(r.report) });
  });

  it('single, nobody granted or configured: the fix names the grant and the operator variable', async () => {
    const d = renamedSet(true);
    d.fake.tables.sys_user_permission_set = [];
    const log = logger();
    const r = await reportAccessUpgrade(d.engine, { catalog: d.catalog, messaging: notifier(), walled: false, logger: log });
    expect(r.delivery).toMatchObject({ outcome: 'undelivered', reason: 'no administrator is configured or granted' });
    expect(log.error.mock.calls.some(([m]) => String(m).includes('Fix: grant admin_full_access in the Default Organization, or set OS_PLATFORM_OWNER_EMAIL.'))).toBe(true);
  });

  it('single, an emit the ingress refuses: reported undelivered with its cause, never thrown — and no fix about configuration', async () => {
    const d = renamedSet(true);
    process.env[OWNER_ENV] = OPERATOR;
    const messaging = { emit: vi.fn(async () => { throw new Error('outbox down'); }) };
    const log = logger();
    const r = await reportAccessUpgrade(d.engine, { catalog: d.catalog, messaging, walled: false, logger: log });
    expect(r.delivery).toMatchObject({ outcome: 'undelivered', recipients: [OPERATOR, 'usr_admin'] });
    const line = String(log.error.mock.calls.find(([m]) => String(m).includes('reached no administrator'))?.[0]);
    expect(line).toContain('the notification ingress refused it (outbox down)');
    expect(line).not.toContain('OS_PLATFORM_OWNER_EMAIL');
  });

  it('walled with no operator configured: the operator line says to name one — no organization is ever told, and no emit is attempted', async () => {
    const d = renamedSet(true);
    const messaging = notifier();
    const log = logger();
    const r = await reportAccessUpgrade(d.engine, { catalog: d.catalog, messaging, walled: true, logger: log });
    expect(r.delivery).toMatchObject({ outcome: 'operator-log', recipients: [] });
    expect(messaging.emit).not.toHaveBeenCalled();
    expect(log.error.mock.calls.some(([m]) => String(m).includes('No operator is configured: set OS_PLATFORM_OWNER_EMAIL'))).toBe(true);
  });

  it('the log line is written beside the notification, once per category', async () => {
    const r = await boot(sharingDeployment(true), 'single');
    const lines = r.log.error.mock.calls.map(([m]) => String(m));
    expect(lines.filter((m) => m.includes('no longer shipped under that name'))).toHaveLength(1);
    expect(lines.filter((m) => m.includes('hold the name of a declared sharing rule'))).toHaveLength(1);
    expect(r.messaging.emit).toHaveBeenCalledTimes(1);
  });
});

describe('criteria fields', () => {
  it('reads field names through the logical operators, first path segment only', () => {
    expect([...criteriaFields({ $and: [{ region: 'west' }, { $or: [{ 'owner.name': 'x' }, { stage: { $in: ['a'] } }] }] })].sort())
      .toEqual(['owner', 'region', 'stage']);
  });
});

// [#40643] The notice an administrator reads: each finding listed itself with
// the step it suggests, plainly saying so when none needs their action,
// bounded, and naming the Setup page that holds the full findings (never the
// server log).
describe('[#40643] the access upgrade notice', () => {
  const report = (over: Partial<AccessUpgradeReport>): AccessUpgradeReport => ({
    orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], adjustments: [], agentCeilingClamps: [], absent: [], ...over,
  });
  const SETUP_EN = "The full findings are in this notification's event under Setup › Audit & Data › Notification Events.";

  it('a dead switch with no effect: the notice says nothing needs the administrator\'s action', () => {
    const notice = accessUpgradeNotice(report({
      orphans: [{ type: 'position', name: 'old_lead', packageId: VENDOR, switchedOff: false }],
    }));
    expect(notice.keyedText.bodyKey).toBe('messages.securityAccessUpgradeNoticeBodyNoAction');
    expect(notice.body).toBe('A package upgrade removed access items your settings name. Nothing was changed, and nothing '
      + "here needs your action:\n• Position 'old_lead': its switch names an item no installed package ships any more "
      + `and has no effect. No action is needed.\n${SETUP_EN}`);
  });

  it('CONTROL: a switched-off orphan asks for a review, so the body asks for action', () => {
    const notice = accessUpgradeNotice(report({
      orphans: [{ type: 'permission', name: 'old_rep', packageId: VENDOR, switchedOff: true }],
    }));
    expect(notice.keyedText.bodyKey).toBe('messages.securityAccessUpgradeNoticeBody');
    expect(notice.body).not.toMatch(/server log|\[security\]/);
    expect(notice.body.split('\n').at(-1)).toBe(SETUP_EN);
  });

  it('each finding is one item with its step: a re-enablement said once, a collision once per rule, references and denies by kind', () => {
    const notice = accessUpgradeNotice(report({
      reEnablements: [{
        type: 'permission', name: 'sales_rep', packageId: VENDOR,
        candidates: [{ name: 'sales_representative', positions: ['sales_lead'] }, { name: 'sales_rep_v2', positions: [] }],
      }],
      orphans: [{ type: 'permission', name: 'sales_rep', packageId: VENDOR, switchedOff: true }],
      collisions: [
        { rule: 'west_deals', packageId: VENDOR, rowId: 'r1', organizationId: 'org_a' },
        { rule: 'west_deals', packageId: VENDOR, rowId: 'r2', organizationId: 'org_b' },
      ],
      brokenReferences: [{
        type: 'sharing_rule', name: 'east_deals', rowId: 'r3', organizationId: 'org_a',
        missing: [{ kind: 'field', name: 'crm_deal.region' }, { kind: 'field', name: 'crm_deal.zone' }],
      }, {
        type: 'permission', name: 'ops_clone', missing: [{ kind: 'object', name: 'crm_gone' }, { kind: 'capability', name: 'export_all' }],
      }],
      uncoveredDenies: [{
        managedSet: 'sales_rep', packageId: VENDOR, customerSet: 'sales_clone', object: 'crm_deal',
        fields: [{ field: 'crm_deal.margin', denies: 'read' }, { field: 'crm_deal.stage', denies: 'edit' }],
      }],
    }));
    expect(notice.keyedText.params.findings.list.map((i) => i.key)).toEqual([
      'messages.securityAccessUpgradeItemReEnablement',
      'messages.securityAccessUpgradeItemCollision',
      'messages.securityAccessUpgradeItemBrokenFields',
      'messages.securityAccessUpgradeItemBrokenObjects',
      'messages.securityAccessUpgradeItemBrokenCapabilities',
      'messages.securityAccessUpgradeItemUncoveredReadDeny',
      'messages.securityAccessUpgradeItemUncoveredEditDeny',
    ]);
    expect(notice.body.split('\n').slice(1, -1)).toEqual([
      "• Permission set 'sales_rep': you switched it off, and package com.acme.crm no longer ships that name but now ships "
        + 'sales_representative, sales_rep_v2, which no switch covers; one of them may be the same item, active again under a '
        + 'new name. Review them and switch the renamed one off.',
      "• Sharing rule 'west_deals': a sharing rule stored here has the name of a sharing rule a package declares, so the "
        + 'stored rule answers and the declared one is not applied. Rename the stored rule, and switch the declared one off '
        + 'if it must not grant.',
      "• Sharing rule 'east_deals': it names fields the installed packages no longer have (crm_deal.region, crm_deal.zone), "
        + 'so that part grants nothing. Edit it to name what the upgraded package ships, or remove those names.',
      "• Permission set 'ops_clone': it names objects the installed packages no longer have (crm_gone), so that part grants "
        + 'nothing. Edit it to name what the upgraded package ships, or remove those names.',
      "• Permission set 'ops_clone': it names capabilities the installed packages no longer have (export_all), so that part "
        + 'grants nothing. Edit it to name what the upgraded package ships, or remove those names.',
      "• Permission set 'sales_clone': it grants crm_deal, while set 'sales_rep' of package com.acme.crm hides its fields "
        + "margin; this set has no entry for them, so they stay visible through it. If this set was copied from 'sales_rep', "
        + 'add entries that hide those fields.',
      "• Permission set 'sales_clone': it grants editing crm_deal, while set 'sales_rep' of package com.acme.crm makes its "
        + "fields stage read-only; this set has no entry for them, so they stay editable through it. If this set was copied "
        + "from 'sales_rep', add entries that make those fields read-only.",
    ]);
    // The object is named by its label in the reader's language, the kind by a catalog word.
    expect(notice.keyedText.params.findings.list[5]!.params.object).toEqual({ object: 'crm_deal', fallback: 'crm_deal' });
    expect(notice.keyedText.params.findings.list[0]!.params.kind)
      .toEqual({ key: 'messages.securityAccessUpgradeKindPermissionSet', fallback: 'Permission set' });
  });

  it(`lists at most ${ACCESS_UPGRADE_NOTICE_LISTED_LIMIT} items, then says how many more`, () => {
    const orphans = Array.from({ length: ACCESS_UPGRADE_NOTICE_LISTED_LIMIT + 5 }, (_, i) => ({
      type: 'position' as const, name: `pos_${String(i).padStart(2, '0')}`, packageId: VENDOR, switchedOff: true,
    }));
    const notice = accessUpgradeNotice(report({ orphans }));
    const list = notice.keyedText.params.findings.list;
    expect(list).toHaveLength(ACCESS_UPGRADE_NOTICE_LISTED_LIMIT + 1);
    expect(list.at(-1)).toMatchObject({ key: 'messages.securityAccessUpgradeItemMore', params: { count: '5' } });
    expect(notice.body.split('\n').slice(-2)).toEqual(['• 5 more item(s) are not listed here.', SETUP_EN]);
  });

  it('[#42617] zh-CN: with adjustments alone, the opening says they differ from the upgraded app, and names nothing renamed or removed', () => {
    const zh = (SecurityTranslations['zh-CN'] as { messages: Record<string, string> }).messages;
    expect(zh.securityAccessUpgradeAdjustmentNoticeBody.startsWith('应用升级之后，你在系统设置中所做的访问调整与应用现在自带的设置不同，或已不再起作用。系统未做任何更改。')).toBe(true);
    for (const locale of Object.keys(SecurityTranslations)) {
      const messages = (SecurityTranslations[locale] as { messages: Record<string, string> }).messages;
      for (const id of ['securityAccessUpgradeAdjustmentNoticeBody', 'securityAccessUpgradeAdjustmentNoticeBodyNoAction']) {
        expect(messages[id], `${locale} ${id}`).not.toBe(messages[id.replace('Adjustment', '')]);
        expect(messages[id], `${locale} ${id}`).toContain('{{findings}}');
      }
    }
  });

  it('zh-CN: the body names 系统设置 › 审计与数据 › 通知事件 and no server log', () => {
    const zh = (SecurityTranslations['zh-CN'] as { messages: Record<string, string> }).messages;
    expect(zh.securityAccessUpgradeNoticeTitle).toBe('升级改变了你的访问设置所覆盖的范围');
    expect(zh.securityAccessUpgradeNoticeBody).toBe('软件包升级重命名、移除了你的访问设置所指向的共享规则、权限集、岗位或能力，'
      + '或与其同名冲突。系统未做任何更改。请逐项查看下列内容，并按建议处理：\n• {{findings}}\n'
      + '完整的发现见“系统设置 › 审计与数据 › 通知事件”中的这条通知事件。');
  });

  // The Setup path is the one the Setup app serves in that language: each
  // segment is the served label of the app, of group_audit_data and of
  // nav_notification_events in that locale's pack.
  it('every locale: both bodies name the Setup path spelled from that locale\'s own Setup pack labels', () => {
    const locales = Object.keys(SecurityTranslations);
    expect(locales).toHaveLength(11);
    for (const locale of locales) {
      const pack = (SetupAppTranslations as Record<string, any>)[locale]?.apps?.setup;
      const path = [pack?.label, pack?.navigation?.group_audit_data?.label, pack?.navigation?.nav_notification_events?.label];
      expect(path.every((segment) => typeof segment === 'string' && segment !== ''), locale).toBe(true);
      const messages = (SecurityTranslations[locale] as { messages: Record<string, string> }).messages;
      for (const id of [
        'securityAccessUpgradeNoticeBody', 'securityAccessUpgradeNoticeBodyNoAction',
        'securityAccessUpgradeAdjustmentNoticeBody', 'securityAccessUpgradeAdjustmentNoticeBodyNoAction',
      ]) {
        expect(messages[id], `${locale} ${id}`).toContain(path.join(' › '));
        expect(messages[id], `${locale} ${id}`).not.toMatch(/server log|\[security\]|日志|日誌|ログ|registro del servidor/);
      }
    }
  });
});

// ── Item 6: the customer's access adjustments, after the upgrade ─────────────

/**
 * [ADR-0168 D2, D4] The pair's adjustment rows judged against the app as the
 * boot installed it, by the one classification the upgrade plan read before
 * the upgrade (`classifyAccessAdjustments`, `@objectstack/core`). The app and
 * its code pair are registered into a REAL engine registry; the plan is the
 * real `planPackageUpgrade` over the installed version's registry.
 */
describe('item 6: the access adjustments after the upgrade are the plan\'s findings', () => {
  const CRM = 'com.example.crm';
  const PAIR = 'com.example.crm.custom';
  const text = { type: 'text' };
  const app = (version: string, extra: Record<string, unknown>) => ({ id: CRM, name: CRM, version, type: 'app', namespace: 'crm', ...extra });
  const V400 = app('4.0.0', {
    objects: [
      { name: 'crm_account', sharingModel: 'public_read_write', fields: { name: text, phone: text } },
      { name: 'crm_opportunity', sharingModel: 'private', fields: { name: text } },
    ],
    positions: [
      { name: 'crm_sales_rep', label: 'Sales rep', permissionSets: ['crm_sales_user'] },
      { name: 'sales_manager', label: 'Sales manager', permissionSets: ['crm_sales_user', 'crm_manager'] },
    ],
    permissions: [
      { name: 'crm_sales_user', objects: { crm_account: { allowRead: true, allowExport: true }, crm_opportunity: { allowRead: true } } },
      { name: 'crm_manager', objects: { crm_account: { allowRead: true } } },
      { name: 'crm_quote_user', objects: { crm_account: { allowRead: true } } },
    ],
  });
  const V410 = app('4.1.0', {
    objects: [
      { name: 'crm_account', sharingModel: 'private', fields: { name: text, mobile: { type: 'text', renamedFrom: ['phone'] } } },
      { name: 'crm_opportunity', sharingModel: 'public_read', fields: { name: text } },
    ],
    positions: [
      { name: 'crm_sales_rep', label: 'Sales rep', permissionSets: ['crm_sales_user', 'crm_quote_user'] },
      { name: 'crm_sales_manager', label: 'Sales manager', renamedFrom: ['sales_manager'], permissionSets: ['crm_sales_user', 'crm_manager'] },
    ],
    permissions: [
      { name: 'crm_sales_user', objects: { crm_account: { allowRead: true, allowExport: false } } },
      { name: 'crm_manager', objects: { crm_account: { allowRead: true } } },
      { name: 'crm_quote_user', objects: { crm_account: { allowRead: true } } },
    ],
  });
  const PAIR_BODY = {
    id: PAIR, name: PAIR, version: '1.0.0', type: 'app', namespace: 'crm_custom', dependencies: { [CRM]: '^4.0.0' },
    objectExtensions: [{ extend: 'crm_account', sharingModel: 'public_read' }, { extend: 'crm_opportunity', sharingModel: 'private' }],
    positionExtensions: [
      { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] },
      { extend: 'sales_manager', removeSets: ['crm_manager'] },
    ],
    permissionExtensions: [
      {
        extend: 'crm_sales_user', package: CRM,
        // S36 (export off), S35 case 3 (delete without read once the app drops the row), S34 (a renamed field hidden).
        objects: { crm_account: { allowExport: false } }, fields: { 'crm_account.phone': { readable: false } },
      },
    ],
  };

  async function engineAt(version: Record<string, unknown>) {
    const ql = new ObjectQL();
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    ql.registerApp(version as any);
    ql.registerApp(PAIR_BODY as any);
    return ql;
  }
  const rowsOf = (ql: { registry: any }) => JSON.stringify([
    ql.registry.listItems('position_extension'), ql.registry.listItems('permission_extension'), ql.registry.getObjectExtensionsOf(PAIR),
  ]);
  const shape = (f: AccessAdjustmentFinding) => [f.class, f.type, f.name, f.cell ?? null];

  it('[ADR-0168 D4.7] names an object that keeps the customer\'s default visibility when the rest of its row is not registered', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ql = new ObjectQL();
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    ql.registerApp(V410 as any);
    ql.registerApp({ ...PAIR_BODY, objectExtensions: [], positionExtensions: [], permissionExtensions: [] } as any);
    const protocol = new ObjectStackProtocolImplementation(ql as any, () => new Map(), undefined) as any;
    const stored = (keys: Record<string, unknown>) => protocol.registerStoredObjectExtension({ extend: 'crm_account', sharingModel: 'public_read', ...keys }, PAIR);
    expect(() => stored({ fields: { odd__c: { label: 'Odd' } } })).toThrow(expect.objectContaining({ code: 'INVALID_METADATA', status: 422 }));

    const d = deployment({});
    (d.engine as any).registry = ql.registry;
    const refused = await boot(d, 'single');
    expect(refused.report.keptDefaultVisibility).toEqual([{ object: 'crm_account', packageId: PAIR, sharingModel: 'public_read' }]);
    // The value itself is judged as any other: in force, against the app's.
    expect(refused.report.adjustments.map(shape)).toEqual([['in_force_wider_than_app', 'object_extension', 'crm_account', 'sharingModel']]);
    expect(refused.log.error.mock.calls.filter(([, , meta]) => meta?.keptDefaultVisibility !== undefined)).toHaveLength(1);
    expect((refused.messaging.emit.mock.calls[0]![0].payload.findings as any).keptDefaultVisibility).toHaveLength(1);

    stored({ fields: { odd__c: text } });
    const corrected = await boot(d, 'single');
    expect(corrected.report.keptDefaultVisibility).toBeUndefined();
    expect(corrected.report.adjustments).toEqual(refused.report.adjustments);
    expect(accessUpgradeSummary(corrected.report)).not.toHaveProperty('keptDefaultVisibility');
  });

  it('[#47920] leaves out a permission cell on an object the pair itself created, and keeps one on an object the pair extends', async () => {
    const ql = new ObjectQL();
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    ql.registerApp(V410 as any);
    ql.registerApp({
      ...PAIR_BODY, positionExtensions: [], objects: [{ name: 'crm_custom_visit', sharingModel: 'private', fields: { note: text } }],
      objectExtensions: [{ extend: 'crm_account', fields: { region__c: text } }],
      permissionExtensions: [{
        extend: 'crm_sales_user', package: CRM, objects: { crm_custom_visit: { allowRead: true }, crm_account: { allowEdit: true } },
        fields: { 'crm_custom_visit.note': { readable: false }, 'crm_account.region__c': { readable: false } },
      }],
    } as any);
    const d = deployment({});
    (d.engine as any).registry = ql.registry;
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.adjustments.map(shape)).toEqual([
      ['in_force_wider_than_app', 'permission_extension', 'crm_sales_user', 'objects.crm_account.allowEdit'],
      ['in_force_narrower_than_app', 'permission_extension', 'crm_sales_user', 'fields.crm_account.region__c.readable'],
    ]);
  });

  it('[ADR-0168 D4.7] names an object as keeping the customer\'s default visibility only where that value is in force', async () => {
    const ql = new ObjectQL();
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    const zone = { name: 'crm_zone', sharingModel: 'private', fields: { name: text } };
    // Beside two objects that take the adjustment, stored in the reverse of the listing order: one that takes none,
    // one another app ships, and one this app no longer ships.
    const OTHER = 'com.example.other';
    ql.registerApp({ id: OTHER, name: OTHER, version: '1.0.0', type: 'app', namespace: 'other', objects: [{ name: 'other_note', sharingModel: 'private', fields: { name: text } }] } as any);
    ql.registerApp({ ...V410, objects: [...(V410 as any).objects, zone,
      { name: 'crm_account_line', sharingModel: 'controlled_by_parent', fields: { account: { type: 'master_detail', reference: 'crm_account', required: true } } },
    ] } as any);
    ql.registerApp({ ...PAIR_BODY, objectExtensions: [], positionExtensions: [], permissionExtensions: [] } as any);
    const protocol = new ObjectStackProtocolImplementation(ql as any, () => new Map(), undefined) as any;
    const targets = ['crm_zone', 'other_note', 'crm_gone', 'crm_account_line', 'crm_account'];
    for (const extend of targets) {
      expect(() => protocol.registerStoredObjectExtension({ extend, sharingModel: 'public_read', fields: { odd__c: { label: 'Odd' } } }, PAIR)).toThrow();
    }
    // Each value is held by the registry, so only the verdict on it tells them apart.
    expect(targets.filter((name) => ql.registry.getObjectContributors(name).some((c) => c.packageId === PAIR))).toEqual(targets);
    const d = deployment({});
    (d.engine as any).registry = ql.registry;
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.adjustments.filter((f) => f.class === 'orphan_harmless').map((f) => f.name)).toEqual(['crm_gone', 'other_note']);
    expect(report.adjustments.map(shape)).toContainEqual(['orphan_tightening_lost', 'object_extension', 'crm_account_line', 'sharingModel']);
    expect(report.keptDefaultVisibility?.map((k) => k.object)).toEqual(['crm_account', 'crm_zone']);
  });

  it('the boot report lists the plan\'s findings (less the plan-only information line), and the rows are untouched', async () => {
    // The installed version, booted with the engine plugin: its `manifest` service answers the plan.
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as any);
    await kernel.use(new ObjectQLPlugin({ registerProtocol: false } as any));
    await kernel.bootstrap();
    let plan: AccessAdjustmentFinding[];
    let before: string;
    try {
      const installed = kernel.getService<ObjectQL>('objectql');
      (installed.registry as { logLevel?: string }).logLevel = 'silent';
      installed.registerApp(V400 as any);
      installed.registerApp(PAIR_BODY as any);
      before = rowsOf(installed);
      const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): Promise<{ environment: { accessAdjustments: AccessAdjustmentFinding[] } }> }>('manifest');
      plan = (await manifest.planUpgrade(V400, V410)).environment.accessAdjustments;
    } finally {
      await kernel.shutdown();
    }
    expect(plan.filter((f) => f.class === 'vendor_added_set').map((f) => f.set)).toEqual(['crm_quote_user']);

    const upgraded = await engineAt(V410);
    const d = deployment({});
    (d.engine as any).registry = upgraded.registry;
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.adjustments.map(shape)).toEqual(plan.filter((f) => f.class !== 'vendor_added_set').map(shape));
    expect(report.adjustments.map(shape)).toEqual([
      ['orphan_tightening_lost', 'permission_extension', 'crm_sales_user', 'fields.crm_account.phone.readable'],
      ['orphan_tightening_lost', 'position_extension', 'sales_manager', null],
      ['in_force_wider_than_app', 'object_extension', 'crm_account', 'sharingModel'],
      ['in_force_wider_than_app', 'position_extension', 'crm_sales_rep', 'addSets.showcase_contributor'],
      ['in_force_narrower_than_app', 'object_extension', 'crm_opportunity', 'sharingModel'],
      ['equal_to_app', 'permission_extension', 'crm_sales_user', 'objects.crm_account.allowExport'],
    ]);
    expect(rowsOf(upgraded)).toBe(before);
  });

  it('a cell on a field a customer added is judged against the object as it is served: in force after an unrelated upgrade, as the plan said', async () => {
    const added = {
      ...PAIR_BODY, positionExtensions: [], objectExtensions: [{ extend: 'crm_account', fields: { region__c: text, stage__c: text } }],
      permissionExtensions: [{
        extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowEdit: true } },
        fields: {
          'crm_account.region__c': { readable: false, editable: false }, 'crm_account.stage__c': { readable: true, editable: false },
          'crm_account.owner_id': { readable: false }, 'crm_account.phone': { readable: false }, 'crm_account.legacy': { readable: false },
        },
      }],
    };
    const v400 = { ...V400, objects: (V400 as any).objects.map((o: any) => (o.name === 'crm_account' ? { ...o, fields: { ...o.fields, legacy: text } } : o)) };
    const reportOf = async (version: Record<string, unknown>) => {
      const ql = new ObjectQL();
      (ql.registry as { logLevel?: string }).logLevel = 'silent';
      ql.registerApp(version as any);
      ql.registerApp(added as any);
      const d = deployment({});
      (d.engine as any).registry = ql.registry;
      return (await collectAccessUpgradeFindings(d.engine, d)).adjustments.map(shape);
    };
    const standing = [
      ['in_force_narrower_than_app', 'permission_extension', 'crm_sales_user', 'fields.crm_account.region__c.readable'],
      ['in_force_narrower_than_app', 'permission_extension', 'crm_sales_user', 'fields.crm_account.region__c.editable'],
      ['in_force_narrower_than_app', 'permission_extension', 'crm_sales_user', 'fields.crm_account.stage__c.editable'],
      ['in_force_narrower_than_app', 'permission_extension', 'crm_sales_user', 'fields.crm_account.owner_id.readable'],
    ];
    const before = await reportOf(v400);
    expect(before).toEqual(expect.arrayContaining(standing));
    expect(before.filter(([cls]) => String(cls).startsWith('orphan'))).toEqual([]);

    // The plan, asked of the installed version's `manifest` service.
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as any);
    await kernel.use(new ObjectQLPlugin({ registerProtocol: false } as any));
    await kernel.bootstrap();
    let plan: AccessAdjustmentFinding[];
    try {
      const engine = kernel.getService<ObjectQL>('objectql');
      (engine.registry as { logLevel?: string }).logLevel = 'silent';
      engine.registerApp(v400 as any);
      engine.registerApp(added as any);
      const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): Promise<{ environment: { accessAdjustments: AccessAdjustmentFinding[] } }> }>('manifest');
      plan = (await manifest.planUpgrade(v400, V410)).environment.accessAdjustments;
    } finally {
      await kernel.shutdown();
    }
    const found = await reportOf(V410);
    expect(found).toEqual(plan.map(shape));
    expect(found).toEqual(expect.arrayContaining(standing));
    expect(found.filter(([cls]) => String(cls).startsWith('orphan'))).toEqual([
      ['orphan_tightening_lost', 'permission_extension', 'crm_sales_user', 'fields.crm_account.phone.readable'],
      ['orphan_harmless', 'permission_extension', 'crm_sales_user', 'fields.crm_account.legacy.readable'],
    ]);
  });

  it('S35 case 3 at boot: the app dropped the row the patch composes over, so the whole set is named unreadable', async () => {
    const v420 = { ...V410, version: '4.2.0', permissions: [{ name: 'crm_sales_user', objects: {} }, ...((V410 as any).permissions as any[]).slice(1)] };
    const pair = structuredClone(PAIR_BODY);
    (pair.permissionExtensions[0] as any).objects = { crm_opportunity: { allowDelete: true } };
    const ql = new ObjectQL();
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    ql.registerApp(v420 as any);
    ql.registerApp(pair as any);
    const d = deployment({});
    (d.engine as any).registry = ql.registry;
    const unreadable = (await collectAccessUpgradeFindings(d.engine, d)).adjustments.filter((f) => f.class === 'unreadable');
    expect(unreadable).toEqual([expect.objectContaining({ type: 'permission_extension', name: 'crm_sales_user', reason: expect.stringMatching(/^objects\.crm_opportunity/) })]);
    expect(unreadable[0].cell).toBeUndefined();
  });

  it('a pair whose app is not registered at all is not reported: no app ships its targets, so no upgrade left one behind', async () => {
    const ql = new ObjectQL();
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    ql.registerApp(PAIR_BODY as any);
    expect(ql.registry.listItems('permission_extension').length).toBeGreaterThan(0); // the row is there to be read
    const d = deployment({});
    (d.engine as any).registry = ql.registry;
    expect((await collectAccessUpgradeFindings(d.engine, d)).adjustments).toEqual([]);
  });

  it('one delivery for the whole set, the fail-open items first, each a keyed message pointing to Setup; the next boot carries the same key', async () => {
    const upgraded = await engineAt(V410);
    const run = async () => {
      const d = deployment({});
      (d.engine as any).registry = upgraded.registry;
      return boot(d, 'single');
    };
    const first = await run();
    expect(first.messaging.emit).toHaveBeenCalledTimes(1);
    const call = first.messaging.emit.mock.calls[0][0];
    expect((call.payload.findings as any).adjustments).toHaveLength(6);
    const keys = (call as any).keyedText.params.findings.list.map((item: { key: string }) => item.key);
    expect(keys).toEqual([
      'messages.securityAccessUpgradeItemAdjustmentTighteningLostRenamed',
      'messages.securityAccessUpgradeItemAdjustmentTighteningLostRenamed',
      'messages.securityAccessUpgradeItemAdjustmentWider',
      'messages.securityAccessUpgradeItemAdjustmentWider',
      'messages.securityAccessUpgradeItemAdjustmentNarrower',
      'messages.securityAccessUpgradeItemAdjustmentEqual',
    ]);
    const notice = accessUpgradeNotice(first.report);
    // [#42617] Only adjustments after a real upgrade: the opening says they differ from the upgraded app.
    expect(notice.keyedText.titleKey).toBe('messages.securityAccessUpgradeNoticeTitle');
    expect(notice.keyedText.bodyKey).toBe('messages.securityAccessUpgradeAdjustmentNoticeBody');
    expect(notice.body.startsWith('The app was upgraded, and your access adjustments differ from what it ships now, or no longer apply. Nothing was changed.')).toBe(true);
    expect(notice.body).not.toMatch(/renamed, removed or collided/);
    // [#42617] The cell and the values in Setup's words.
    expect(notice.body).toContain("Object 'crm_account', default visibility: the app's value is 'Only the owner'; your setting 'Everyone can view' is still in force and is wider than the app's. Review it in Setup");
    // [#42617] The position a rename leads to by its label param, over the app's label for it.
    expect(notice.body).toContain("Position 'sales_manager': the app renamed sales_manager to Sales manager, and your adjustment stays on the old name, so this tightening no longer takes effect in the new version. Set it again on Sales manager in Setup.");
    const renamedTo = notice.keyedText.params.findings.list.slice(0, 2).map((item) => item.params.renamedTo);
    expect(renamedTo).toEqual(expect.arrayContaining([
      { position: 'crm_sales_manager', fallback: 'Sales manager' },
      // The field a rename leads to: no label served for it here, so its fallback is `object.field`.
      { object: 'crm_account', field: 'mobile', fallback: 'crm_account.mobile' },
    ]));
    const second = await run();
    expect(second.messaging.emit.mock.calls[0][0].dedupKey).toBe(call.dedupKey);
  });

  // [#42617] What a line names besides the adjusted item: the position or
  // field a rename leads to, and the set an app adds, by the messaging
  // service's typed label params over the labels the app declares.
  it('[#42617] a renamed position and field are named by label; the plan sentence keeps API names', async () => {
    const upgraded = await engineAt(V410);
    const d = deployment({});
    (d.engine as any).registry = upgraded.registry;
    const served = d.engine.getObject;
    (d.engine as any).getObject = (name: string) => (name === 'crm_account'
      ? { name, label: 'Account', fields: { name: { type: 'text' }, mobile: { type: 'text', label: 'Mobile' } } }
      : served(name));
    const r = await boot(d, 'single');
    expect(r.report.adjustmentLabels?.field).toEqual({ 'crm_account.mobile': 'Mobile' });
    expect(r.report.adjustmentLabels?.position_extension).toEqual({ crm_sales_rep: 'Sales rep', crm_sales_manager: 'Sales manager' });
    const list = accessUpgradeNotice(r.report).keyedText.params.findings.list;
    expect(list.map((item) => item.params.renamedTo).slice(0, 2)).toEqual(expect.arrayContaining([
      { position: 'crm_sales_manager', fallback: 'Sales manager' },
      { object: 'crm_account', field: 'mobile', fallback: 'Mobile' },
    ]));
    const body = accessUpgradeNotice(r.report).body;
    expect(body).toContain('the app renamed crm_account.phone to Mobile, and your adjustment stays on the old name');
    expect(body).toContain('Set it again on Mobile in Setup.');
    // The plan's sentence (a developer surface) keeps the API names.
    const field = r.report.adjustments.find((f) => f.renamedTo === 'crm_account.mobile')!;
    expect(accessAdjustmentSentence(field)).toContain('Set it again on crm_account.mobile in Setup.');
  });

  it('[#42617] the set an app adds is named by its label param, over the label its manifest declares', () => {
    const f: AccessAdjustmentFinding = {
      class: 'vendor_added_set', type: 'position_extension', name: 'crm_sales_rep', package: CRM, set: 'crm_quote_user', requiresAcknowledgement: false,
    } as AccessAdjustmentFinding;
    const report = {
      orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], agentCeilingClamps: [], absent: [],
      adjustments: [f],
      adjustmentLabels: { position_extension: { crm_sales_rep: 'Sales rep' }, permission_extension: { crm_quote_user: 'Quote user' } },
    };
    const [item] = accessUpgradeNotice(report).keyedText.params.findings.list;
    expect(item.params).toMatchObject({
      name: { position: 'crm_sales_rep', fallback: 'Sales rep' },
      set: { permissionSet: 'crm_quote_user', fallback: 'Quote user' },
    });
    expect(item.fallback).toBe("Position 'Sales rep': the new version of the app adds the permission set Quote user to it, and it is in force beside your adjustment. No action is needed.");
    // No `{ key }` label param is left on the line.
    expect(JSON.stringify(item.params)).not.toMatch(/"key":"(permissions|positions)\./);
    expect(accessAdjustmentSentence(f)).toContain('adds the permission set crm_quote_user to it');
  });

  /**
   * [ruling 7877990623, S32 = B] The plan's information line needs the
   * previous version, which only the marketplace door holds: the door records
   * it in the app's ledger entry at the install, and the boot replays it from
   * that record (`AccessUpgradeRecordReader`, the door's read-only service).
   * The record here is what the door writes for the plan's findings, as
   * `marketplace-install-local-access-upgrade.test.ts` pins on the door.
   */
  const fullShape = (f: AccessAdjustmentFinding) => [f.class, f.type, f.name, f.cell ?? f.set ?? null];
  async function plannedUpgrade(): Promise<AccessAdjustmentFinding[]> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as any);
    await kernel.use(new ObjectQLPlugin({ registerProtocol: false } as any));
    await kernel.bootstrap();
    try {
      const installed = kernel.getService<ObjectQL>('objectql');
      (installed.registry as { logLevel?: string }).logLevel = 'silent';
      installed.registerApp(V400 as any);
      installed.registerApp(PAIR_BODY as any);
      const manifest = kernel.getService<{ planUpgrade(a: unknown, b: unknown): Promise<{ environment: { accessAdjustments: AccessAdjustmentFinding[] } }> }>('manifest');
      return (await manifest.planUpgrade(V400, V410)).environment.accessAdjustments;
    } finally {
      await kernel.shutdown();
    }
  }
  /** The door's record of the plan: each `vendor_added_set` as a position and a set. */
  const recordOf = (plan: AccessAdjustmentFinding[], extra: Array<{ position: string; set: string }> = []): AccessUpgradeRecordReader => ({
    vendorAddedSets: (id) => (id === CRM
      ? [...plan.filter((f) => f.class === 'vendor_added_set').map((f) => ({ position: f.name, set: f.set as string })), ...extra]
      : undefined),
  });

  it('S32: a marketplace-installed app\'s boot report lists the plan\'s findings, the information line included, in the same one delivery', async () => {
    const plan = await plannedUpgrade();
    const upgraded = await engineAt(V410);
    const before = rowsOf(upgraded);
    const run = async (record?: AccessUpgradeRecordReader) => {
      const d = deployment({});
      (d.engine as any).registry = upgraded.registry;
      return boot(d, 'single', record);
    };
    // A recorded set on a position the customer no longer adjusts is not replayed.
    const replayed = await run(recordOf(plan, [{ position: 'crm_support_rep', set: 'crm_quote_user' }]));
    expect(replayed.report.adjustments.map(fullShape)).toEqual(plan.map(fullShape));
    expect(replayed.report.adjustments.at(-1)).toEqual({
      class: 'vendor_added_set', type: 'position_extension', name: 'crm_sales_rep', package: CRM, set: 'crm_quote_user', requiresAcknowledgement: false,
    });
    expect(replayed.report.planOnlyVendorAddedSets).toBeUndefined();
    expect(replayed.messaging.emit).toHaveBeenCalledTimes(1);
    const call = replayed.messaging.emit.mock.calls[0][0] as any;
    expect(call.payload.findings.adjustments).toHaveLength(7);
    const list = call.keyedText.params.findings.list as Array<{ key: string; params: Record<string, unknown>; fallback: string }>;
    expect(list.at(-1)).toMatchObject({
      key: 'messages.securityAccessUpgradeItemAdjustmentVendorAddedSet',
      // [#42617] The position and the added set by their typed label params, resolved per recipient
      // as `/meta` serves them (the set's manifest entry carries no label here, so its name stands).
      params: expect.objectContaining({
        name: { position: 'crm_sales_rep', fallback: 'Sales rep' },
        set: { permissionSet: 'crm_quote_user', fallback: 'crm_quote_user' },
      }),
      fallback: "Position 'Sales rep': the new version of the app adds the permission set crm_quote_user to it, and it is in force beside your adjustment. No action is needed.",
    });
    // The line is part of the finding set: the digest moves with it, and holds across boots.
    const without = await run(recordOf([]));
    expect(without.messaging.emit.mock.calls[0][0].dedupKey).not.toBe(call.dedupKey);
    expect((await run(recordOf(plan))).messaging.emit.mock.calls[0][0].dedupKey).toBe(call.dedupKey);
    expect(rowsOf(upgraded)).toBe(before);
  });

  it('S32 alone: an information line, so the notice says nothing needs the administrator\'s action', async () => {
    const pair = { ...structuredClone(PAIR_BODY), objectExtensions: [], permissionExtensions: [], positionExtensions: [{ extend: 'crm_sales_rep', removeSets: ['crm_sales_user'] }] };
    const ql = new ObjectQL();
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    ql.registerApp(V410 as any);
    ql.registerApp(pair as any);
    const d = deployment({});
    (d.engine as any).registry = ql.registry;
    const r = await boot(d, 'single', { vendorAddedSets: () => [{ position: 'crm_sales_rep', set: 'crm_quote_user' }] });
    expect(r.report.adjustments.map(fullShape)).toEqual([
      ['in_force_narrower_than_app', 'position_extension', 'crm_sales_rep', 'removeSets.crm_sales_user'],
      ['vendor_added_set', 'position_extension', 'crm_sales_rep', 'crm_quote_user'],
    ]);
    expect(accessUpgradeNotice(r.report).keyedText.bodyKey).toBe('messages.securityAccessUpgradeAdjustmentNoticeBodyNoAction');
  });

  it('S32 for an app loaded from code: one boot-log sentence says the plan alone lists it, and the report carries no such line', async () => {
    const upgraded = await engineAt(V410);
    for (const record of [undefined, { vendorAddedSets: () => undefined }]) {
      const d = deployment({});
      (d.engine as any).registry = upgraded.registry;
      const r = await boot(d, 'single', record);
      expect(r.report.adjustments.some((f) => f.class === 'vendor_added_set')).toBe(false);
      expect(r.report.planOnlyVendorAddedSets).toEqual([CRM]);
      const lines = r.log.info.mock.calls.filter(([m]) => String(m).includes('is loaded from code'));
      expect(lines).toHaveLength(1);
      expect(String(lines[0][0])).toContain(`${CRM} is loaded from code, not installed through the marketplace door`);
      expect(String(lines[0][0])).toContain('listed only by the upgrade plan');
    }
  });

  it('CONTROL: an app whose pair adjusts no position gets no such sentence, and a record is not read for it', async () => {
    const pair = { ...structuredClone(PAIR_BODY), positionExtensions: [] };
    const ql = new ObjectQL();
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    ql.registerApp(V410 as any);
    ql.registerApp(pair as any);
    const d = deployment({});
    (d.engine as any).registry = ql.registry;
    const record = { vendorAddedSets: vi.fn(() => undefined) };
    const r = await boot(d, 'single', record);
    expect(r.report.planOnlyVendorAddedSets).toBeUndefined();
    expect(record.vendorAddedSets).not.toHaveBeenCalled();
    expect(r.log.info.mock.calls.some(([m]) => String(m).includes('is loaded from code'))).toBe(false);
  });

  // [#42587, ruling 8000446908 「只在升级影响到时才提醒」] Adjustments made on
  // the installed version are not an upgrade's: a restart tells nobody about
  // them. Read from each row's recorded `basedOn` against the installed
  // manifest version.
  describe('[#42587] adjustments with no upgrade since', () => {
    const pairAt = (basedOn: Array<string | undefined>) => {
      const stamp = <T extends Record<string, unknown>>(row: T, i: number): T => (basedOn[i] === undefined ? row : { ...row, basedOn: basedOn[i] });
      return {
        ...structuredClone(PAIR_BODY),
        // In force on V410: a set added to the position, and export on where the app has it off — both wider —
        // and the object's default visibility set private, narrower than the app's.
        objectExtensions: [stamp({ extend: 'crm_opportunity', sharingModel: 'private' }, 2)],
        positionExtensions: [stamp({ extend: 'crm_sales_rep', addSets: [{ name: 'crm_manager', package: CRM }] }, 0)],
        permissionExtensions: [stamp({ extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowExport: true } } }, 1)],
      };
    };
    const bootAt = async (pair: Record<string, unknown>, version: Record<string, unknown> = V410, labels: Record<string, string> = {}) => {
      const ql = new ObjectQL();
      (ql.registry as { logLevel?: string }).logLevel = 'silent';
      ql.registerApp(version as any);
      ql.registerApp(pair as any);
      const d = deployment({});
      (d.engine as any).registry = ql.registry;
      const served = d.engine.getObject;
      (d.engine as any).getObject = (name: string) => {
        const object = served(name);
        return labels[name] !== undefined ? { ...(object ?? { name }), label: labels[name] } : object;
      };
      return boot(d, 'single');
    };
    it('every row written on the installed version, the object row included: nobody is told, and the log lists them all', async () => {
      const r = await bootAt(pairAt(['4.1.0', '4.1.0', '4.1.0']));
      expect(r.delivery).toEqual({ outcome: 'clean', recipients: [] });
      expect(r.messaging.emit).not.toHaveBeenCalled();
      expect(r.report.adjustments.map(shape)).toEqual([
        ['in_force_wider_than_app', 'permission_extension', 'crm_sales_user', 'objects.crm_account.allowExport'],
        ['in_force_wider_than_app', 'position_extension', 'crm_sales_rep', 'addSets.crm_manager'],
        ['in_force_narrower_than_app', 'object_extension', 'crm_opportunity', 'sharingModel'],
      ]);
      const review = r.log.error.mock.calls.find(([m]) => String(m).includes('need review'));
      expect((review?.[2] as any)?.count).toBe(2);
      expect(r.log.info.mock.calls.some(([m]) => String(m).includes('1 access adjustment cell(s) need no action'))).toBe(true);

      // Security posture: what is told alone moves. The same rows with no
      // `basedOn` give the same findings and acknowledgements, and are told.
      const unstamped = await bootAt(pairAt([undefined, undefined, undefined]));
      expect(unstamped.report.adjustments).toEqual(r.report.adjustments);
      expect(r.report.adjustments.map((f) => f.requiresAcknowledgement)).toEqual([true, true, false]);
      expect((unstamped.messaging.emit.mock.calls[0][0].payload.findings as any).adjustments).toHaveLength(3);
    });

    it('CONTROL: a row written on another version, or recording none, is told alone, with the opening after an upgrade — the object row too', async () => {
      const row = ['position_extension', 'permission_extension', 'object_extension'];
      for (const [basedOn, told] of [
        [['4.1.0', '4.0.0', '4.1.0'], 1], [['4.1.0', undefined, '4.1.0'], 1], [['4.1.0', '4.1.0', '4.0.0'], 2], [['4.1.0', '4.1.0', undefined], 2],
      ] as Array<[Array<string | undefined>, number]>) {
        const r = await bootAt(pairAt(basedOn));
        const sent = r.messaging.emit.mock.calls[0][0] as any;
        expect(sent.payload.findings.adjustments.map((f: AccessAdjustmentFinding) => f.type), String(basedOn)).toEqual([row[told]]);
        expect(sent.keyedText.titleKey).toBe('messages.securityAccessUpgradeNoticeTitle');
        // The set's cell is wider than the app's, the object's narrower.
        expect(sent.keyedText.bodyKey).toBe(`messages.securityAccessUpgradeAdjustmentNoticeBody${told === 1 ? '' : 'NoAction'}`);
      }
    });

    // Fork 2's common part: the set, position and object are named by label,
    // resolved per recipient — [#42617] each by its typed label param over the
    // authored label, never a `{ key }` read through the catalog's
    // default-locale fallback. [#42617] The cell and the values in Setup's words.
    it('names the set, position and object by label; the plan sentence keeps API names', async () => {
      const labelled = structuredClone(V410) as any;
      labelled.permissions.find((p: any) => p.name === 'crm_sales_user').label = 'Sales user';
      const pair = { ...pairAt([]), objectExtensions: [{ extend: 'crm_opportunity', sharingModel: 'public_read_write' }] };
      const r = await bootAt(pair, labelled, { crm_opportunity: 'Opportunity' });
      const unlabelled = await bootAt(pair);
      expect(r.report.adjustments).toEqual(unlabelled.report.adjustments);
      expect(accessUpgradeDedupKey(r.report)).toBe(accessUpgradeDedupKey(unlabelled.report));
      expect(r.report.adjustmentLabels).toEqual({
        permission_extension: { crm_sales_user: 'Sales user' },
        position_extension: { crm_sales_rep: 'Sales rep' },
        object_extension: { crm_opportunity: 'Opportunity' },
      });
      const notice = accessUpgradeNotice(r.report);
      const names = notice.keyedText.params.findings.list.map((item) => item.params.name);
      expect(names).toEqual(expect.arrayContaining([
        { permissionSet: 'crm_sales_user', fallback: 'Sales user' },
        { position: 'crm_sales_rep', fallback: 'Sales rep' },
        { object: 'crm_opportunity', fallback: 'Opportunity' },
      ]));
      // [#42617] The cell in Setup's words: object × operation, a position's set, the default visibility.
      expect(notice.body).toContain("Permission set 'Sales user', crm_account × Export");
      expect(notice.body).toContain('Position \'Sales rep\', permission set “crm_manager”');
      expect(notice.body).toContain("Object 'Opportunity', default visibility");
      expect(notice.body).not.toMatch(/'crm_sales_user'|'crm_sales_rep'|'crm_opportunity'/);
      // The plan's sentence (`os package install --dry-run`, a developer surface) keeps the API name.
      const set = r.report.adjustments.find((f) => f.type === 'permission_extension')!;
      expect(accessAdjustmentSentence(set)).toContain("Permission set 'crm_sales_user'");

      // No label read: the param falls back to the API name, and still resolves per recipient.
      const bare = accessUpgradeNotice(unlabelled.report).keyedText.params.findings.list.map((item) => item.params.name);
      expect(bare).toEqual(expect.arrayContaining([
        { permissionSet: 'crm_sales_user', fallback: 'crm_sales_user' },
        { object: 'crm_opportunity', fallback: 'crm_opportunity' },
      ]));
    });

    it('CONTROL: a finding beside the adjustments keeps the upgrade title', async () => {
      const r = await bootAt(pairAt(['4.1.0', '4.1.0', '4.1.0']));
      const notice = accessUpgradeNotice({
        ...r.report,
        orphans: [{ type: 'permission', name: 'old_rep', packageId: CRM, switchedOff: true }],
      });
      expect(notice.keyedText.titleKey).toBe('messages.securityAccessUpgradeNoticeTitle');
      expect(notice.keyedText.bodyKey).toBe('messages.securityAccessUpgradeNoticeBody');
    });
  });

  // [#44012] After an upgrade the notification tells what Setup's upgrade
  // notices list, by the one judgement the findings door reads: the cells the
  // upgrade changed, on rows not written since. The log lists every finding.
  describe('[#44012] the notification tells only what the upgrade left owed', () => {
    const EXTRA = 'position_crm_sales_rep_extra';
    /** 4.2.0 stops exporting accounts for quote users, and changes nothing else the customer adjusted. */
    const V420 = {
      ...V410,
      version: '4.2.0',
      permissions: (V410 as any).permissions.map((p: any) => (p.name === 'crm_quote_user' ? { ...p, objects: { crm_account: { allowRead: false } } } : p)),
    };
    /** Three adjustments the app never touched, and one on the value 4.2.0 changes. */
    const pairOn = (basedOn: Partial<Record<'position' | 'sales' | 'quote' | 'object', string>>) => ({
      ...structuredClone(PAIR_BODY),
      permissions: [{ name: EXTRA, label: 'Sales rep · supplemental', objects: { crm_account: { allowRead: true } } }],
      objectExtensions: [{ extend: 'crm_opportunity', sharingModel: 'private', basedOn: basedOn.object }],
      positionExtensions: [{ extend: 'crm_sales_rep', addSets: [{ name: EXTRA, package: PAIR }], basedOn: basedOn.position }],
      permissionExtensions: [
        { extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowExport: true } }, basedOn: basedOn.sales },
        { extend: 'crm_quote_user', package: CRM, objects: { crm_account: { allowRead: false } }, basedOn: basedOn.quote },
      ],
    });
    const ALL_410 = { position: '4.1.0', sales: '4.1.0', quote: '4.1.0', object: '4.1.0' };
    type Cell = { type: string; name: string; cell: string; basedOn: string };
    /** What the door records of 4.1.0 → `to`: the cells its own check marks unchanged, at the `basedOn` their rows had. */
    const recordOfUpgrade = (pair: Record<string, unknown>, to: Record<string, unknown>): Cell[] => {
      const ql = new ObjectQL();
      (ql.registry as { logLevel?: string }).logLevel = 'silent';
      ql.registerApp(V410 as any);
      ql.registerApp(pair as any);
      return classifyAccessUpgradeAdjustments(readAccessAdjustmentRows(ql.registry as any), {
        previous: () => appAccessSideOf(V410), current: () => appAccessSideOf(to),
      }).filter((f) => f.unchanged).map((f) => ({ type: f.type, name: f.name, cell: f.cell!, basedOn: '4.1.0' }));
    };
    const run = async (pair: Record<string, unknown>, version: Record<string, unknown>, record?: AccessUpgradeRecordReader, posture: 'single' | 'walled' = 'single', ledger: Row[] = []) => {
      const ql = new ObjectQL();
      (ql.registry as { logLevel?: string }).logLevel = 'silent';
      ql.registerApp(version as any);
      ql.registerApp(pair as any);
      const catalog = ql.registry.listItems('permission').map((p: any): Entry => ({ type: 'permission', name: p.name, packageId: p._packageId, definition: p }));
      const d = deployment({ catalog, ledger });
      (d.engine as any).registry = ql.registry;
      return boot(d, posture, record);
    };
    const door = (cells: Cell[]): AccessUpgradeRecordReader => ({
      vendorAddedSets: () => [], unchangedAdjustments: (id) => (id === CRM ? cells : undefined),
    });
    const cellsOf = (r: Awaited<ReturnType<typeof boot>>) =>
      ((r.messaging.emit.mock.calls[0]?.[0].payload.findings as any)?.adjustments as AccessAdjustmentFinding[] | undefined)?.map((f) => `${f.name} ${f.cell}`);
    const listed = (r: Awaited<ReturnType<typeof boot>>) => (r.messaging.emit.mock.calls[0]?.[0] as any)?.keyedText.params.findings.list as unknown[];
    const logged = (r: Awaited<ReturnType<typeof boot>>) =>
      [...r.log.error.mock.calls, ...r.log.info.mock.calls].flatMap((call) => (call.at(-1) as any)?.adjustments?.items ?? []);

    it('an upgrade that changes one of four adjusted cells: one line, in the payload too; the log still lists all four', async () => {
      const pair = pairOn(ALL_410);
      const cells = recordOfUpgrade(pair, V420);
      expect(cells).toHaveLength(3);
      const r = await run(pair, V420, door(cells));
      expect(r.report.adjustments).toHaveLength(4);
      expect(cellsOf(r)).toEqual(['crm_quote_user objects.crm_account.allowRead']);
      expect(listed(r)).toHaveLength(1);
      // The rest of the notice is read from the same findings: nothing on the one left asks for action.
      expect((r.messaging.emit.mock.calls[0][0] as any).keyedText.bodyKey).toBe('messages.securityAccessUpgradeAdjustmentNoticeBodyNoAction');
      expect(logged(r)).toHaveLength(4);
    });

    it('the digest is of what is told: an adjustment nothing is owed on does not move it', async () => {
      const pair = pairOn(ALL_410);
      const first = await run(pair, V420, door(recordOfUpgrade(pair, V420)));
      const fewer = { ...pair, objectExtensions: [] };
      const second = await run(fewer, V420, door(recordOfUpgrade(fewer, V420)));
      expect(second.report.adjustments).toHaveLength(3);
      expect(first.messaging.emit.mock.calls[0][0].dedupKey).toBe(second.messaging.emit.mock.calls[0][0].dedupKey);
    });

    for (const posture of ['single', 'walled'] as const) {
      it(`${posture}: an upgrade that changes none of them tells nobody`, async () => {
        const same = { ...V410, version: '4.1.1' };
        const pair = pairOn(ALL_410);
        const r = await run(pair, same, door(recordOfUpgrade(pair, same)), posture);
        expect(r.report.adjustments).toHaveLength(4);
        expect(r.delivery).toEqual({ outcome: 'clean', recipients: [] });
        expect(r.messaging.emit).not.toHaveBeenCalled();
        expect(r.log.error.mock.calls.some(([m]) => String(m).startsWith('[security] platform operator:'))).toBe(false);
      });
    }

    it('a row kept on the upgraded version is no longer told, and with it gone nothing is', async () => {
      const cells = recordOfUpgrade(pairOn(ALL_410), V420);
      const r = await run(pairOn({ ...ALL_410, quote: '4.2.0' }), V420, door(cells));
      expect(r.delivery.outcome).toBe('clean');
    });

    it('a finding of another kind is told beside them as before', async () => {
      const same = { ...V410, version: '4.1.1' };
      const pair = pairOn(ALL_410);
      const r = await run(pair, same, door(recordOfUpgrade(pair, same)), 'single', [switchedOff('permission', 'crm_gone', CRM)]);
      expect(cellsOf(r)).toEqual([]);
      expect((r.messaging.emit.mock.calls[0][0].payload.findings as any).orphans).toHaveLength(1);
      // The re-enablement, and no adjustment line.
      expect(listed(r)).toHaveLength(1);
    });

    it('CONTROL: what is not known to be settled is told — no record, an older door, a row without basedOn, a record of an earlier row', async () => {
      const all = pairOn(ALL_410);
      expect(cellsOf(await run(all, V420))).toHaveLength(4);
      expect(cellsOf(await run(all, V420, { vendorAddedSets: () => [] }))).toHaveLength(4);
      const cells = recordOfUpgrade(all, V420);
      expect(cellsOf(await run(pairOn({}), V420, door(cells)))).toHaveLength(4);
      expect(cellsOf(await run(all, V420, door(cells.map((c) => ({ ...c, basedOn: '4.0.0' })))))).toHaveLength(4);
    });

    it('CONTROL: a tightening the upgrade left behind is told, whatever else is settled', async () => {
      const renamed = { ...V410, version: '4.2.0', positions: [{ name: 'crm_rep', label: 'Rep', renamedFrom: ['crm_sales_rep'], permissionSets: ['crm_sales_user'] }] };
      const pair = { ...pairOn(ALL_410), positionExtensions: [{ extend: 'crm_sales_rep', removeSets: ['crm_quote_user'], basedOn: '4.1.0' }] };
      const r = await run(pair, renamed, door(recordOfUpgrade(pair, renamed)));
      const told = (r.messaging.emit.mock.calls[0][0].payload.findings as any).adjustments as AccessAdjustmentFinding[];
      expect(told.map((f) => [f.class, f.name])).toEqual([['orphan_tightening_lost', 'crm_sales_rep']]);
    });

    // Saving one cell of a set stamps the whole row, the cells the app renamed away included.
    it('a tightening lost on a row written on the installed version is still told, under the upgrade\'s wording', async () => {
      const orphanOn = (sales: string) => ({
        ...pairOn({ ...ALL_410, sales }),
        permissionExtensions: [{
          extend: 'crm_sales_user', package: CRM, basedOn: sales,
          objects: { crm_account: { allowExport: true } }, fields: { 'crm_account.phone': { readable: false } },
        }],
      });
      const upgraded = await run(orphanOn('4.2.0'), V420, door(recordOfUpgrade(pairOn(ALL_410), V420)));
      expect(cellsOf(upgraded)).toEqual(['crm_sales_user fields.crm_account.phone.readable']);

      // Every row on the installed version: still told, and as the upgrade's.
      const alone = { ...orphanOn('4.2.0'), objectExtensions: [], positionExtensions: [] };
      const r = await run(alone, V420, door([]));
      const sent = r.messaging.emit.mock.calls[0][0] as any;
      expect(cellsOf(r)).toContain('crm_sales_user fields.crm_account.phone.readable');
      expect(sent.keyedText.titleKey).toBe('messages.securityAccessUpgradeNoticeTitle');
      expect(sent.keyedText.bodyKey).toBe('messages.securityAccessUpgradeAdjustmentNoticeBody');
    });

    it('a supplemental set of the customer\'s own package is named by its label', async () => {
      const r = await run(pairOn(ALL_410), V420);
      expect(r.report.adjustmentLabels?.permission_extension?.[EXTRA]).toBe('Sales rep · supplemental');
      const body = String(r.messaging.emit.mock.calls[0][0].payload.body);
      expect(body).toContain('permission set “Sales rep · supplemental”');
      expect(body).not.toContain(EXTRA);
    });
  });
});

// [#42617] An adjustment line's cell and values in Setup's words, read per
// recipient: the notice's keyed text rendered by the messaging service's real
// renderer over this package's own bundle, the way a delivery renders it.
describe('[#42617] an adjustment line says its cell and values in Setup\'s words, per recipient', () => {
  const CRM = 'com.example.crm';
  const finding = (over: Partial<AccessAdjustmentFinding>): AccessAdjustmentFinding => ({
    type: 'permission_extension', name: 'crm_sales_user', package: CRM, class: 'in_force_wider_than_app', requiresAcknowledgement: true, ...over,
  } as AccessAdjustmentFinding);
  const ADJUSTMENTS: AccessAdjustmentFinding[] = [
    finding({ cell: 'objects.crm_deal.allowCreate', value: true, appValue: false }),
    finding({ cell: 'objects.crm_deal.readScope', value: 'org', appValue: 'own' }),
    finding({ cell: 'systemPermissions.export_reports', value: true, appValue: false }),
    finding({ type: 'position_extension', name: 'crm_sales_rep', cell: 'addSets.crm_auditor', value: true, appValue: false }),
    finding({ class: 'in_force_narrower_than_app', requiresAcknowledgement: false, cell: 'fields.crm_deal.amount.readable', value: false, appValue: true }),
    finding({ class: 'in_force_narrower_than_app', requiresAcknowledgement: false, type: 'object_extension', name: 'crm_deal', cell: 'sharingModel', value: 'private', appValue: 'public_read' }),
    finding({ class: 'equal_to_app', requiresAcknowledgement: false, cell: 'tabPermissions.crm_app', value: 'default_on', appValue: 'default_on' }),
  ];
  const REPORT: AccessUpgradeReport = {
    orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], agentCeilingClamps: [], absent: [],
    adjustments: ADJUSTMENTS,
    adjustmentLabels: {
      permission_extension: { crm_sales_user: 'Sales user', crm_auditor: 'Auditor' },
      position_extension: { crm_sales_rep: 'Sales rep' },
      object_extension: { crm_deal: 'Deal' },
      field: { 'crm_deal.amount': 'Amount' },
    },
  };
  /** The deployment: authored (`sourceLocale`) in `en`, defaulting and falling back to `zh-CN`, a zh-CN pack naming the items. */
  function deploymentI18n(): FileI18nAdapter {
    const i18n = new FileI18nAdapter({ defaultLocale: 'zh-CN', fallbackLocale: 'zh-CN' });
    for (const [locale, data] of Object.entries(SecurityTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
    i18n.loadTranslations('zh-CN', {
      permissions: { crm_sales_user: { label: '销售用户' }, crm_auditor: { label: '审计员' } },
      positions: { crm_sales_rep: { label: '销售代表' } },
      objects: { crm_deal: { label: '商机', fields: { amount: { label: '金额' } } } },
    });
    i18n.setSourceLocale('en');
    return i18n;
  }
  /** The engine the renderer reads an object's and a field's served label from. */
  const served = { getSchema: (name: string) => (name === 'crm_deal' ? { name, label: 'Deal', fields: { amount: { type: 'number', label: 'Amount' } } } : undefined) };
  const linesFor = (locale: string, i18n = deploymentI18n()): string[] => {
    const notice = accessUpgradeNotice(REPORT);
    const renderer = new NotificationTextRenderer({ getData: () => served as never, getI18n: () => i18n as never });
    return renderer.render(notice.keyedText, { title: notice.title, body: notice.body }, locale).body.split('\n').slice(1, -1);
  };
  const RAW = /objects\.|fields\.|sharingModel|systemPermissions\.|tabPermissions\.|addSets|removeSets|readScope|\btrue\b|\bfalse\b|public_read|\bprivate\b|default_on|'org'|'own'/;

  it('zh-CN: the cell and both values in Setup\'s zh words, the items by their zh-CN labels', () => {
    expect(linesFor('zh-CN')).toEqual([
      '• 权限集「销售用户」，商机 × 创建：应用的值是「不允许」；你的设置「允许」仍在生效，比应用的值更宽。请在系统设置中查看：采用应用的值，或保持你的设置。',
      '• 权限集「销售用户」，商机 × 记录范围（看）：应用的值是「本人」；你的设置「全组织」仍在生效，比应用的值更宽。请在系统设置中查看：采用应用的值，或保持你的设置。',
      '• 权限集「销售用户」，系统功能「export_reports」：应用的值是「不允许」；你的设置「允许」仍在生效，比应用的值更宽。请在系统设置中查看：采用应用的值，或保持你的设置。',
      '• 岗位「销售代表」，权限集「审计员」：应用的值是「不允许」；你的设置「允许」仍在生效，比应用的值更宽。请在系统设置中查看：采用应用的值，或保持你的设置。',
      '• 权限集「销售用户」，商机.金额 × 可读：应用的值是「允许」；你的设置「不允许」仍在生效，比应用的值更窄。无需处理；如要采用应用的值，请在系统设置中采用。',
      '• 对象「商机」，默认可见范围：应用的值是「所有人可查看」；你的设置「仅负责人」仍在生效，比应用的值更窄。无需处理；如要采用应用的值，请在系统设置中采用。',
      '• 权限集「销售用户」，应用「crm_app」的可见：你的设置「显示，并在首次登录时打开」现在与应用的值相同。可以在系统设置中清理；保留也不会有任何变化。',
    ]);
  });

  it('en: the cell and both values in Setup\'s en words', () => {
    const lines = linesFor('en');
    expect(lines).toEqual([
      "• Permission set 'Sales user', Deal × Create: the app's value is 'Not allowed'; your setting 'Allowed' is still in force and is wider than the app's. Review it in Setup: adopt the app's value, or keep yours.",
      "• Permission set 'Sales user', Deal × Record scope (view): the app's value is 'Own'; your setting 'Whole organization' is still in force and is wider than the app's. Review it in Setup: adopt the app's value, or keep yours.",
      "• Permission set 'Sales user', system function “export_reports”: the app's value is 'Not allowed'; your setting 'Allowed' is still in force and is wider than the app's. Review it in Setup: adopt the app's value, or keep yours.",
      "• Position 'Sales rep', permission set “Auditor”: the app's value is 'Not allowed'; your setting 'Allowed' is still in force and is wider than the app's. Review it in Setup: adopt the app's value, or keep yours.",
      "• Permission set 'Sales user', Deal.Amount × Readable: the app's value is 'Allowed'; your setting 'Not allowed' is still in force and is narrower than the app's. No action is needed; to take the app's value, adopt it in Setup.",
      "• Object 'Deal', default visibility: the app's value is 'Everyone can view'; your setting 'Only the owner' is still in force and is narrower than the app's. No action is needed; to take the app's value, adopt it in Setup.",
      "• Permission set 'Sales user', app “crm_app” visibility: your setting 'Shown, and opened at first sign-in' is now the same as the app's. It can be cleaned up in Setup; nothing changes if it stays.",
    ]);
    // The literal the notice carries (no i18n service) is the same English.
    const notice = accessUpgradeNotice(REPORT);
    expect(notice.body.split('\n').slice(1, -1)).toEqual(lines);
  });

  it('a reader in the deployment\'s source locale reads the authored labels and the en words, never the default locale\'s rows', () => {
    const i18n = deploymentI18n();
    expect(i18n.t('permissions.crm_sales_user.label', 'en')).toBe('销售用户'); // the default-locale row t() falls back to
    const lines = linesFor('en', i18n);
    expect(lines[0]).toBe("• Permission set 'Sales user', Deal × Create: the app's value is 'Not allowed'; your setting 'Allowed' is still in force and is wider than the app's. Review it in Setup: adopt the app's value, or keep yours.");
    expect(lines.join('\n')).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('no line says a cell address or a stored value, in any locale', () => {
    for (const locale of Object.keys(SecurityTranslations)) {
      const lines = linesFor(locale);
      expect(lines, locale).toHaveLength(ADJUSTMENTS.length);
      for (const line of lines) expect(line, `${locale}: ${line}`).not.toMatch(RAW);
    }
  });

  it('the cell is one keyed sentence with its own params; the plan\'s sentence keeps the address and the stored values', () => {
    const [first] = accessUpgradeNotice(REPORT).keyedText.params.findings.list;
    expect(first.params.cell).toEqual({
      key: 'messages.securityAccessCellObject',
      params: { object: { object: 'crm_deal', fallback: 'Deal' }, operation: { key: 'messages.securityAccessOperationAllowCreate', fallback: 'Create' } },
      fallback: 'Deal × Create',
    });
    expect(first.params.value).toEqual({ key: 'messages.securityAccessValueAllowed', fallback: 'Allowed' });
    expect(first.params.appValue).toEqual({ key: 'messages.securityAccessValueNotAllowed', fallback: 'Not allowed' });
    expect(accessAdjustmentSentence(ADJUSTMENTS[0]!)).toBe("Permission set 'crm_sales_user', objects.crm_deal.allowCreate: the app's value is 'false'; your setting 'true' is still in force and is wider than the app's. Review it in Setup: adopt the app's value, or keep yours.");
  });

  it('CONTROL: a value the cell does not take, and an operation with no word, are said as stored', () => {
    const notice = accessUpgradeNotice({
      ...REPORT,
      adjustments: [
        finding({ class: 'unreadable', type: 'object_extension', name: 'crm_deal', cell: 'sharingModel', value: 'everyone', reason: 'x' }),
        finding({ cell: 'objects.crm_deal.allowTeleport', value: true, appValue: false }),
      ],
    });
    expect(notice.body).toContain('your default visibility setting everyone is not a value it takes');
    expect(notice.body).toContain("Deal × allowTeleport: the app's value is 'Not allowed'");
  });
});

// [#42306] Item 7: a package-shipped set above the AI ceiling that an AI
// service account holds is reported, never refused; the end-to-end upgrade is
// pinned in `access-upgrade-report.wiring.test.ts`.
describe('[#42306] item 7: a package-shipped set above the AI ceiling an AI account holds', () => {
  const BOT = { id: 'usr_bot', name: 'Field Assistant', principal_kind: 'agent' };
  const PERSON = { id: 'usr_ann', name: 'Ann', principal_kind: 'human' };
  const ABOVE = { objects: { account: { allowRead: true, viewAllRecords: true, modifyAllRecords: true } } };
  const held = (opts: { set?: Entry; grants?: Row[]; failOn?: string } = {}) => {
    const d = deployment({
      catalog: [opts.set ?? vendor('permission', 'acme_ai_reader', ABOVE)],
      objects: { sys_user: ['id', 'name', 'principal_kind'] },
    });
    d.fake.tables.sys_user = [BOT, PERSON];
    d.fake.tables.sys_user_permission_set.push(...(opts.grants ?? [
      { id: 'g_bot', user_id: BOT.id, permission_set: 'acme_ai_reader', organization_id: DEFAULT_ORG },
    ]));
    if (opts.failOn) d.fake.failOn = opts.failOn;
    return d;
  };

  it('names the set, its package, the clamped items, the AI account and the remedy', async () => {
    const d = held();
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.agentCeilingClamps).toEqual([{
      set: 'acme_ai_reader',
      packageId: VENDOR,
      items: ['objects.account.viewAllRecords', 'objects.account.modifyAllRecords'],
      accounts: [{ id: BOT.id, displayName: BOT.name, direct: true, positions: [] }],
      remedy: { readScope: 'org' },
    }]);
    const notice = accessUpgradeNotice(report);
    expect(notice.keyedText.bodyKey).toBe('messages.securityAccessUpgradeNoticeBody');
    expect(notice.keyedText.params.findings.list.map((i) => i.key)).toEqual(['messages.securityAccessUpgradeItemAgentCeilingClamp']);
  });

  it('CONTROL: a person holding the same set is not an AI account — nothing is reported', async () => {
    const d = held({ grants: [{ id: 'g_ann', user_id: PERSON.id, permission_set: 'acme_ai_reader', organization_id: DEFAULT_ORG }] });
    expect((await collectAccessUpgradeFindings(d.engine, d)).agentCeilingClamps).toEqual([]);
  });

  it('CONTROL: a set the environment authored is not a shipped set — the edit gate answers it, not this report', async () => {
    const d = held({ set: customer('permission', 'acme_ai_reader', ABOVE) });
    expect((await collectAccessUpgradeFindings(d.engine, d)).agentCeilingClamps).toEqual([]);
  });

  it('a holder read that fails stops the report, naming the set: an unread holder is never "no AI account"', async () => {
    const d = held({ failOn: 'sys_user' });
    const report = await collectAccessUpgradeFindings(d.engine, d);
    expect(report.stopped).toBe('scan-unreadable');
    expect(report.stoppedReading).toBe("the AI service accounts holding permission set 'acme_ai_reader'");
    expect(report.agentCeilingClamps).toEqual([]);
  });

  it('agentCeiling: false leaves it unread (the marketplace door\'s pre-write check)', async () => {
    const d = held();
    expect((await collectAccessUpgradeFindings(d.engine, { ...d, agentCeiling: false })).agentCeilingClamps).toEqual([]);
  });
});
