// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24447] The upgrade-impact comparison for the non-access classes and its
 * boot report — one pin per finding class, each beside a CONTROL in which the
 * upgrade left the customer's state intact and nothing is raised; the
 * acceptance case under `single` (the administrator is told) and walled (the
 * operator alone).
 *
 * The engine is an in-memory double of the reads the report makes (`find` by
 * equality, `getObject`), and the registry a double of the `SchemaRegistry`
 * reads it declares (`UpgradeImpactRegistry`). Both are the module's declared
 * seams. The plugin's own wiring, on a real engine and registry, is pinned in
 * `upgrade-impact-report.wiring.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetPlatformAdminEmailMemo } from '@objectstack/core';
import {
  NAV_DIAGNOSTICS,
  SCHEMA_REGISTRY,
  SETTINGS_SERVICE,
  UPGRADE_IMPACT_TOPIC,
  collectUpgradeImpactFindings,
  reportUpgradeImpact,
  upgradeImpactDedupKey,
  type NavDiagnosticLike,
  type ObjectContributorLike,
  type SettingsManifestLike,
  type UpgradeImpactRegistry,
  type UpgradeImpactReport,
} from './upgrade-impact-report.js';
import type { UpgradeReportNotifier } from './upgrade-report-delivery.js';
import { UPGRADE_IMPACT_NOTICE_LISTED_LIMIT, upgradeImpactNotice } from './upgrade-impact-notice.js';
import { zhCNUpgradeReportTopicMessages } from './translations/upgrade-report-topics.js';

const OWNER_ENV = 'OS_PLATFORM_OWNER_EMAIL';
const OPERATOR = 'operator@vendor.example';
const DEFAULT_ORG = 'org_default';
const VENDOR = 'com.acme.crm';
const OTHER_VENDOR = 'com.acme.addon';
const AUTHORED = 'app.customer_crm';

afterEach(() => {
  delete process.env[OWNER_ENV];
  resetPlatformAdminEmailMemo();
  vi.restoreAllMocks();
});

type Row = Record<string, unknown>;

/** The stores the deployment holds, by name. */
const STORES = [
  'sys_metadata_activation', 'sys_metadata', 'sys_webhook', 'sys_setting', 'sys_platform_setting',
  'sys_organization', 'sys_user_permission_set',
];

/** The double refuses what it does not implement, rather than matching it silently. */
function matches(row: Row, where: Row): boolean {
  for (const [key, value] of Object.entries(where)) {
    const among = (value as { $in?: unknown[] } | null)?.$in;
    if (Array.isArray(among)) {
      if (!among.includes(row[key])) return false;
      continue;
    }
    if (key.startsWith('$') || (value !== null && typeof value === 'object')) {
      throw new Error(`the engine double does not implement the where clause ${key}`);
    }
    if (row[key] !== value) return false;
  }
  return true;
}

interface Fake {
  tables: Record<string, Row[]>;
  stores: string[];
  failOn?: string;
  registry?: Partial<UpgradeImpactRegistry>;
  finds: Array<{ object: string; fields?: string[] }>;
}

function fakeEngine(fake: Fake) {
  return {
    registry: fake.registry,
    getObject: (name: string) => (fake.stores.includes(name) ? { name, fields: {} } : undefined),
    async find(object: string, options: Record<string, any>): Promise<Row[]> {
      fake.finds.push({ object, fields: options.fields });
      if (fake.failOn === object) throw new Error(`${object} is unreachable`);
      const where = (options.where ?? {}) as Row;
      const rows = (fake.tables[object] ?? []).filter((row) => matches(row, where));
      const offset = options.offset ?? 0;
      return rows.slice(offset, offset + (options.limit ?? rows.length));
    },
  };
}

/** One registered item: a code artifact unless `tenant`. */
interface Item { type: string; name: string; packageId?: string; member?: string; tenant?: boolean; body?: Row }

/** One served object: its owner, its overlay and extenders, and the actions it serves. */
interface ObjectFixture {
  name: string;
  owner?: { packageId: string; fields: string[] };
  overlay?: { packageId?: string; fields: string[] };
  extenders?: Array<{ packageId: string; fields: string[] }>;
  actions?: Array<{ name: string; packageId?: string; tenant?: boolean; body?: Row }>;
}

const bodyOf = (i: Item) => ({
  name: i.name,
  _packageId: i.packageId ?? 'sys_metadata',
  _provenance: i.tenant ? 'org' : 'package',
  ...(i.member === undefined ? {} : { locale: i.member }),
  ...(i.body ?? {}),
});

/** A double of the `SchemaRegistry` reads, answering as the real one does. */
function fakeRegistry(r: {
  items?: Item[];
  objects?: ObjectFixture[];
  packages?: Record<string, { source: string; disabled?: boolean; manifest?: Row }>;
  apps?: Record<string, NavDiagnosticLike[]>;
}): UpgradeImpactRegistry {
  const items = r.items ?? [];
  const objects = r.objects ?? [];
  const packages: Record<string, { source: string; disabled?: boolean; manifest?: Row }> = {
    [VENDOR]: { source: 'code' }, [OTHER_VENDOR]: { source: 'code' }, [AUTHORED]: { source: 'authored' }, ...(r.packages ?? {}),
  };
  const disabled = (id?: string) => !!id && packages[id]?.disabled === true;
  const contributors = (o: ObjectFixture): ObjectContributorLike[] => [
    ...(o.owner ? [{ packageId: o.owner.packageId, ownership: 'own', definition: { name: o.name, fields: Object.fromEntries(o.owner.fields.map((f) => [f, {}])), _packageId: o.owner.packageId } }] : []),
    ...(o.overlay ? [{ packageId: o.overlay.packageId ?? 'sys_metadata', ownership: 'overlay', definition: { name: o.name, fields: Object.fromEntries(o.overlay.fields.map((f) => [f, {}])), _provenance: 'org' } }] : []),
    ...(o.extenders ?? []).map((e) => ({ packageId: e.packageId, ownership: 'extend', definition: { name: o.name, fields: Object.fromEntries(e.fields.map((f) => [f, {}])) } })),
  ];
  return {
    // Like the real lookup: prefer the named package, else any package's artifact.
    getArtifactItem(type, name, packageId, member) {
      const artifacts = items.filter((i) => i.type === type && i.name === name && !i.tenant && i.packageId
        && (member === undefined || i.member === member));
      const found = artifacts.find((i) => i.packageId === packageId) ?? artifacts[0];
      return found ? bodyOf(found) : undefined;
    },
    listItems(type, packageId, options) {
      return items.filter((i) => i.type === type && (!packageId || i.packageId === packageId)
        && (options?.includeDisabledPackages === true || !disabled(i.packageId))).map(bodyOf);
    },
    getAllObjects() {
      return objects.map((o) => ({
        name: o.name,
        _packageId: o.owner?.packageId,
        actions: (o.actions ?? []).map((a) => ({
          name: a.name,
          ...(a.packageId ? { _packageId: a.packageId } : {}),
          ...(a.tenant ? { _provenance: 'org' } : {}),
          ...(a.body ?? {}),
        })),
      }));
    },
    getObjectContributors(name) {
      const o = objects.find((x) => x.name === name);
      return o ? contributors(o) : [];
    },
    getPackagedObjectOwner(name) {
      const o = objects.find((x) => x.name === name);
      return o?.owner ? { packageId: o.owner.packageId } : undefined;
    },
    getPackage: (id) => packages[id],
    isPackageDisabled: disabled,
    isObjectPackageDisabled: (name) => disabled(objects.find((o) => o.name === name)?.owner?.packageId),
    isActionWithheldByDisabledPackage: (action) => disabled((action as { _packageId?: string })._packageId),
    packageScopedHoldersOf(type, name, _caller, options) {
      const ids = items.filter((i) => i.type === type && i.name === name && !i.tenant && i.packageId).map((i) => i.packageId!);
      return [...new Set(ids)].filter((id) => options?.includeDisabledPackages === true || !disabled(id));
    },
    getAllApps: () => Object.keys(r.apps ?? {}).map((name) => ({ name })),
    getAppNavDiagnostics: (app) => r.apps?.[app] ?? [],
  };
}

const MANIFESTS: SettingsManifestLike[] = [
  { namespace: 'mail', specifiers: [{ type: 'group', label: 'Sender' }, { key: 'from_address', type: 'text' }, { key: 'reply_to', type: 'text' }] },
  { namespace: 'storage', specifiers: [{ key: 'provider', type: 'select' }] },
];

/** A deployment: its stored state, its registry, and the people to tell. */
function deployment(opts: {
  ledger?: Row[];
  stored?: Row[];
  webhooks?: Row[];
  settings?: Row[];
  platformSettings?: Row[];
  registry?: Parameters<typeof fakeRegistry>[0] | null;
  manifests?: SettingsManifestLike[] | null;
  stores?: string[];
}) {
  const fake: Fake = {
    stores: opts.stores ?? STORES,
    finds: [],
    registry: opts.registry === null ? undefined : fakeRegistry(opts.registry ?? {}),
    tables: {
      sys_metadata_activation: opts.ledger ?? [],
      sys_metadata: opts.stored ?? [],
      sys_webhook: opts.webhooks ?? [],
      sys_setting: opts.settings ?? [],
      sys_platform_setting: opts.platformSettings ?? [],
      sys_organization: [{ id: DEFAULT_ORG, slug: 'default' }],
      sys_user_permission_set: [
        { id: 'g_admin', user_id: 'usr_admin', permission_set: 'admin_full_access', organization_id: DEFAULT_ORG },
      ],
    },
  };
  const settings = opts.manifests === null ? undefined : { listManifests: () => opts.manifests ?? MANIFESTS };
  return { fake, engine: fakeEngine(fake), settings };
}

const switchedOff = (metadata_type: string, name: string, package_id: string | null = VENDOR): Row =>
  ({ id: `act_${metadata_type}_${name}`, metadata_type, name, package_id, active: false });
const storedRow = (type: string, name: string, package_id: string | null, extra: Row = {}): Row =>
  ({ id: `md_${type}_${name}_${package_id ?? 'none'}`, type, name, package_id, state: 'active', ...extra });

const notifier = () => {
  const emit = vi.fn(async (_input: Parameters<UpgradeReportNotifier['emit']>[0]) => ({ notificationId: 'n1' }));
  return { emit };
};
const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

/** Run the boot entry under a posture; the operator address is always configured. */
async function boot(d: ReturnType<typeof deployment>, posture: 'single' | 'walled') {
  process.env[OWNER_ENV] = OPERATOR;
  resetPlatformAdminEmailMemo();
  const messaging = notifier();
  const log = logger();
  const out = await reportUpgradeImpact(d.engine, { settings: d.settings, messaging, walled: posture === 'walled', logger: log });
  return { ...out, messaging, log };
}

const errorLines = (r: Awaited<ReturnType<typeof boot>>) => r.log.error.mock.calls.map(([m]) => String(m));

// ── C: the switched types ────────────────────────────────────────────────────

/** The acceptance: a flow the customer switched off, renamed by the vendor. */
const renamedFlow = (renamed: boolean) => deployment({
  ledger: [switchedOff('flow', 'acme_lead_router')],
  registry: {
    items: [
      { type: 'flow', name: renamed ? 'acme_lead_routing' : 'acme_lead_router', packageId: VENDOR },
      { type: 'flow', name: 'acme_nightly_sync', packageId: VENDOR },
      { type: 'flow', name: 'acme_other_vendor_flow', packageId: OTHER_VENDOR },
    ],
  },
});

describe('flow: a switched-off flow renamed by the vendor', () => {
  for (const posture of ['single', 'walled'] as const) {
    it(`${posture}: names the old name and every unswitched name of its package, and tells ${posture === 'single' ? 'the administrator' : 'the operator alone'}`, async () => {
      const r = await boot(renamedFlow(true), posture);
      expect(r.report.reEnablements).toEqual([{
        type: 'flow', name: 'acme_lead_router', packageId: VENDOR, candidates: ['acme_lead_routing', 'acme_nightly_sync'],
      }]);
      expect(r.report.orphans).toEqual([{ type: 'flow', name: 'acme_lead_router', packageId: VENDOR, switchedOff: true }]);
      expect(errorLines(r).some((m) => m.includes('a rename that makes the item active again'))).toBe(true);
      // The orphan is the re-enablement's own row: it is not logged a second time.
      expect(errorLines(r).some((m) => m.includes('so the switch covers nothing'))).toBe(false);
      if (posture === 'single') {
        expect(r.delivery.outcome).toBe('notified');
        const input = r.messaging.emit.mock.calls[0][0];
        expect({ topic: input.topic, audience: [...input.audience], organizationId: input.organizationId, dedupKey: input.dedupKey })
          .toEqual({ topic: UPGRADE_IMPACT_TOPIC, audience: [OPERATOR, 'usr_admin'], organizationId: DEFAULT_ORG, dedupKey: upgradeImpactDedupKey(r.report) });
        expect((input.payload as any).counts.reEnablements).toBe(1);
      } else {
        expect(r.messaging.emit).not.toHaveBeenCalled();
        expect(r.delivery).toMatchObject({ outcome: 'operator-log', recipients: [OPERATOR] });
        const line = r.log.error.mock.calls.find(([m]) => String(m).startsWith('[security] platform operator:'));
        expect(String(line?.[0])).toContain('the upgrade impact findings above are deployment-level');
        expect(line?.[2]).toEqual({ findingSet: upgradeImpactDedupKey(r.report), operators: [OPERATOR] });
      }
    });

    it(`${posture} CONTROL: the switched-off name still ships — no finding, nobody told`, async () => {
      const r = await boot(renamedFlow(false), posture);
      expect(r.report.orphans).toEqual([]);
      expect(r.report.reEnablements).toEqual([]);
      expect(r.delivery.outcome).toBe('clean');
      expect(r.messaging.emit).not.toHaveBeenCalled();
      expect(r.log.info.mock.calls.some(([m]) => String(m).includes('upgrade impact report: every flow'))).toBe(true);
    });
  }

  it('a candidate a ledger row already covers is no candidate; a row with no package is an orphan, never a re-enablement; a switched-ON orphan is a dead row', async () => {
    const d = deployment({
      ledger: [
        switchedOff('flow', 'acme_lead_router'),
        switchedOff('flow', 'acme_nightly_sync'),
        switchedOff('flow', 'env_gone', null),
        { ...switchedOff('webhook', 'acme_old_hook'), active: true },
      ],
      registry: {
        items: [
          { type: 'flow', name: 'acme_lead_routing', packageId: VENDOR },
          { type: 'flow', name: 'acme_nightly_sync', packageId: VENDOR },
          { type: 'webhook', name: 'acme_new_hook', packageId: VENDOR },
        ],
      },
    });
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect(report.reEnablements.map((r) => [r.name, r.candidates])).toEqual([['acme_lead_router', ['acme_lead_routing']]]);
    expect(report.orphans.map((o) => [o.type, o.name, o.switchedOff])).toEqual([
      ['flow', 'acme_lead_router', true], ['flow', 'env_gone', true], ['webhook', 'acme_old_hook', false],
    ]);
  });

  it('a disabled package\'s switched-off flow is no orphan: its items are withheld, not gone', async () => {
    const d = deployment({
      ledger: [switchedOff('flow', 'acme_lead_router')],
      registry: { items: [{ type: 'flow', name: 'acme_lead_router', packageId: VENDOR }], packages: { [VENDOR]: { source: 'code', disabled: true } } },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).orphans).toEqual([]);
  });

  it('[#44069] a tenant-authored flow of the switched name is no shipped flow, and the row still holds it off: no orphan', async () => {
    const d = deployment({
      ledger: [switchedOff('flow', 'acme_lead_router')],
      registry: { items: [{ type: 'flow', name: 'acme_lead_router', packageId: VENDOR, tenant: true }] },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).orphans).toEqual([]);
  });

  it('[#44069] beside a re-enablement the row stays listed, whoever has the name: the notice and its key are the ones already told', async () => {
    const renamed = (own: Item[]) => deployment({
      ledger: [switchedOff('flow', 'acme_lead_router')],
      registry: { items: [{ type: 'flow', name: 'acme_lead_routing', packageId: VENDOR }, ...own] },
    });
    const bare = await boot(renamed([]), 'single');
    const own = await boot(renamed([{ type: 'flow', name: 'acme_lead_router', tenant: true }]), 'single');
    expect(own.report).toEqual(bare.report);
    expect(own.report.reEnablements.map((r) => r.candidates)).toEqual([['acme_lead_routing']]);
    // The key `main` gave this finding set before a name the environment has was counted.
    expect(upgradeImpactDedupKey(own.report)).toBe('system.upgrade_impact:644fa185146fa54713d29cc52ac514bc');
  });
});

// [#44069] A switch is a leftover only when nothing here has its name.
describe('a switched-off flow or action the environment wrote itself', () => {
  /** The keys `main` gave a real leftover before a name the environment has was counted. */
  const KEY_ON_MAIN = {
    flow: 'system.upgrade_impact:c3bcebf52b42d70fb35038a884cbf668',
    action: 'system.upgrade_impact:10086426efc8fb302b598e041fd877f5',
  };
  for (const type of ['flow', 'action'] as const) {
    const run = async (item: Partial<Item> | null, row: Row = {}, disabled = false) => {
      const d = deployment({
        ledger: [{ ...switchedOff(type, 'env_own', item?.packageId ?? null), ...row }],
        registry: {
          items: item === null ? [] : [{ type, name: 'env_own', tenant: true, ...item }],
          packages: { [AUTHORED]: { source: 'authored', disabled } },
        },
      });
      return boot(d, 'single');
    };

    it(`${type}: in no package, in a customization package, and in a disabled one it is no leftover, and nobody is told`, async () => {
      for (const r of [await run({}), await run({ packageId: AUTHORED }), await run({ packageId: AUTHORED }, {}, true), await run({}, { active: true })]) {
        expect(r.report.orphans).toEqual([]);
        expect(r.delivery.outcome).toBe('clean');
      }
    });

    it(`${type}: with its package uninstalled, nothing has the name: a leftover, told in the words and under the key it already had`, async () => {
      const r = await run(null, { package_id: AUTHORED });
      expect(r.report.orphans).toEqual([{ type, name: 'env_own', packageId: AUTHORED, switchedOff: true }]);
      expect((r.messaging.emit.mock.calls[0][0].payload as any).body).toContain("'env_own': you switched it off, and no installed package ships it any more");
      expect(upgradeImpactDedupKey(r.report)).toBe(KEY_ON_MAIN[type]);
    });

    it(`${type}: another item's name, or the name in the other type, does not keep the row in use`, async () => {
      expect((await run({ name: 'env_other' })).report.orphans.map((o) => o.name)).toEqual(['env_own']);
      expect((await run({ type: type === 'flow' ? 'action' : 'flow' })).report.orphans.map((o) => o.name)).toEqual(['env_own']);
    });
  }

  it('webhook: a webhook row is its package\'s switch alone, so an own item of the name changes nothing', async () => {
    const d = deployment({
      ledger: [switchedOff('webhook', 'acme_hook')],
      registry: { items: [{ type: 'webhook', name: 'acme_hook', tenant: true }] },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).orphans.map((o) => o.name)).toEqual(['acme_hook']);
  });
});

describe('action: a switched-off action, renamed or declared on a second object', () => {
  const objects = (opts: { renamed?: boolean; second?: boolean }): ObjectFixture[] => [
    { name: 'lead', owner: { packageId: VENDOR, fields: ['id'] }, actions: [{ name: opts.renamed ? 'acme_convert_lead' : 'acme_convert' }] },
    { name: 'contact', owner: { packageId: OTHER_VENDOR, fields: ['id'] }, actions: opts.second ? [{ name: 'acme_convert' }] : [] },
    { name: 'note', actions: [{ name: 'env_action', tenant: true }] },
  ];

  it('renamed: an orphan and a suspected re-enablement naming the embedded action its object\'s package ships', async () => {
    const d = deployment({ ledger: [switchedOff('action', 'acme_convert')], registry: { objects: objects({ renamed: true }) } });
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect(report.reEnablements).toEqual([{ type: 'action', name: 'acme_convert', packageId: VENDOR, candidates: ['acme_convert_lead'] }]);
    expect(report.sharedActionSwitches).toEqual([]);
  });

  it('declared on a second object by an upgrade: the one row switches both off', async () => {
    const d = deployment({ ledger: [switchedOff('action', 'acme_convert')], registry: { objects: objects({ second: true }) } });
    const r = await boot(d, 'single');
    expect(r.report.sharedActionSwitches).toEqual([{ name: 'acme_convert', packageId: VENDOR, objects: ['contact', 'lead'] }]);
    expect(r.report.orphans).toEqual([]);
    expect(errorLines(r).some((m) => m.includes('declared on more than one object'))).toBe(true);
    expect(r.delivery.outcome).toBe('notified');
  });

  it('CONTROL: one object declares it — no finding; a standalone code action resolves the name too', async () => {
    const d = deployment({
      ledger: [switchedOff('action', 'acme_convert'), switchedOff('action', 'acme_global_export')],
      registry: { objects: objects({}), items: [{ type: 'action', name: 'acme_global_export', packageId: VENDOR }] },
    });
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect(report.orphans).toEqual([]);
    expect(report.sharedActionSwitches).toEqual([]);
  });

  it('a switched-ON row on a shared name is no finding: it switches nothing off', async () => {
    const d = deployment({
      ledger: [{ ...switchedOff('action', 'acme_convert'), active: true }],
      registry: { objects: objects({ second: true }) },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).sharedActionSwitches).toEqual([]);
  });

  // [#43760] "No object" is one more place a switched-off name can be in use.
  const objectLess = (over: Partial<Item> = {}): Item => ({ type: 'action', name: 'acme_convert', packageId: OTHER_VENDOR, ...over });
  const shared = async (registry: Parameters<typeof fakeRegistry>[0]) => {
    const d = deployment({ ledger: [switchedOff('action', 'acme_convert')], registry });
    return (await collectUpgradeImpactFindings(d.engine, d)).sharedActionSwitches;
  };
  const NO_OBJECT = { name: 'acme_convert', packageId: VENDOR, objects: ['lead'], onNoObject: true };

  it('[#43760] on one object and by an action on no object: a finding, told to the administrator in words for it', async () => {
    const d = deployment({ ledger: [switchedOff('action', 'acme_convert')], registry: { objects: objects({}), items: [objectLess()] } });
    const r = await boot(d, 'single');
    expect(r.report.sharedActionSwitches).toEqual([NO_OBJECT]);
    expect(errorLines(r).some((m) => m.includes('by an action that belongs to no object'))).toBe(true);
    expect((r.messaging.emit.mock.calls[0][0].payload as any).body).toContain(
      "Action 'acme_convert': you switched it off, and the name is now used on lead and also by an action that belongs to no object, so");
  });

  it('[#43760] on two objects and on no object: the finding names all three places', async () => {
    expect(await shared({ objects: objects({ second: true }), items: [objectLess()] })).toEqual([{ ...NO_OBJECT, objects: ['contact', 'lead'] }]);
  });

  it('[#43760] an action on no object the environment wrote, or host code registered with no package, counts: the row stops it too', async () => {
    expect(await shared({ objects: objects({}), items: [objectLess({ packageId: undefined, tenant: true })] })).toEqual([NO_OBJECT]);
    expect(await shared({ objects: objects({}), items: [objectLess({ packageId: undefined })] })).toEqual([NO_OBJECT]);
  });

  it('[#43760] CONTROL: on no object alone, once or in two packages, is one place', async () => {
    expect(await shared({ items: [objectLess()] })).toEqual([]);
    expect(await shared({ items: [objectLess(), objectLess({ packageId: VENDOR })] })).toEqual([]);
  });

  it('[#43760] CONTROL: a standalone action that names an object is that object\'s, counted once', async () => {
    for (const body of [{ objectName: 'lead' }, { object: 'lead' }]) {
      expect(await shared({ objects: objects({}), items: [objectLess({ packageId: VENDOR, body })] })).toEqual([]);
    }
  });

  it('[#43760] only what the server serves counts: not a disabled package\'s action, nor its object\'s', async () => {
    const packages = { [OTHER_VENDOR]: { source: 'code', disabled: true } };
    expect(await shared({ objects: objects({}), items: [objectLess()], packages })).toEqual([]);
    expect(await shared({ objects: objects({ second: true }), packages })).toEqual([]);
  });

  it('[#43760] only what the row stops counts: not an api action on another origin, which the browser calls itself', async () => {
    const api = (target: string) => ({ type: 'api', target });
    expect(await shared({ objects: objects({}), items: [objectLess({ body: api('https://partner.example/x') })] })).toEqual([]);
    expect(await shared({ objects: objects({}), items: [objectLess({ body: api('/api/v1/x') })] })).toEqual([NO_OBJECT]);
    const [lead, contact] = objects({ second: true });
    expect(await shared({ objects: [lead, { ...contact, actions: [{ name: 'acme_convert', body: api('//partner.example/x') }] }] })).toEqual([]);
  });

  it('[#43760] a finding on objects alone keeps its shape, so the key under which it was already told', async () => {
    const d = deployment({ ledger: [switchedOff('action', 'acme_convert')], registry: { objects: objects({ second: true }) } });
    // The key `main` gave this finding set before "no object" was counted.
    expect(upgradeImpactDedupKey(await collectUpgradeImpactFindings(d.engine, d))).toBe('system.upgrade_impact:31f73ce398fe88b2e29a4a7be5d618e5');
  });
});

describe('stored flow: a row whose name a package now ships', () => {
  it('names the row and the package whose flow runs instead; a plural type spelling is the same type', async () => {
    const d = deployment({
      stored: [storedRow('flow', 'acme_lead_router', null), storedRow('flows', 'acme_nightly_sync', AUTHORED), storedRow('flow', 'env_only', null)],
      registry: { items: [{ type: 'flow', name: 'acme_lead_router', packageId: VENDOR }, { type: 'flow', name: 'acme_nightly_sync', packageId: VENDOR }] },
    });
    const r = await boot(d, 'single');
    expect(r.report.shadowedFlows).toEqual([
      { name: 'acme_lead_router', rowId: 'md_flow_acme_lead_router_none', rowPackageId: null, packageId: VENDOR },
      { name: 'acme_nightly_sync', rowId: `md_flows_acme_nightly_sync_${AUTHORED}`, rowPackageId: AUTHORED, packageId: VENDOR },
    ]);
    expect(errorLines(r).some((m) => m.includes('the stored one never does'))).toBe(true);
  });

  it('[#45525] a flow that runs is no finding: a package\'s own flow of the name, and the declared override of the shipping package', async () => {
    const PAIR = `${VENDOR}.custom`;
    const overrides = { overrides: { package: VENDOR } };
    const d = deployment({
      stored: [
        storedRow('flow', 'acme_lead_router', null),
        storedRow('flow', 'acme_lead_router', AUTHORED, { metadata: '{"label":"Ours"}' }),
        storedRow('flow', 'acme_nightly_sync', PAIR, { metadata: JSON.stringify(overrides) }),
        storedRow('flow', 'acme_undeclared', PAIR, { metadata: '{}' }),
        storedRow('flow', 'acme_lead_router', 'com.gone', { metadata: '{}' }),
      ],
      registry: {
        items: ['acme_lead_router', 'acme_nightly_sync', 'acme_undeclared'].map((name) => ({ type: 'flow', name, packageId: VENDOR })),
        packages: {
          [VENDOR]: { source: 'code', manifest: { id: VENDOR, type: 'app', namespace: 'acme' } },
          [AUTHORED]: { source: 'authored', manifest: { id: AUTHORED, type: 'app', namespace: 'ours' } },
          [PAIR]: { source: 'authored', manifest: { id: PAIR, type: 'app', namespace: 'acme' } },
        },
      },
    });
    const { shadowedFlows } = await collectUpgradeImpactFindings(d.engine, d);
    expect(shadowedFlows.map((f) => [f.name, f.rowPackageId])).toEqual([
      ['acme_lead_router', 'com.gone'], ['acme_lead_router', null], ['acme_undeclared', PAIR],
    ]);
    // The bodies are read for the bound rows of a shipped name alone.
    expect(d.fake.finds.filter((f) => f.fields?.includes('metadata'))).toHaveLength(1);
  });

  it('CONTROL: no package ships the stored names — no finding', async () => {
    const d = deployment({
      stored: [storedRow('flow', 'env_only', null)],
      registry: { items: [{ type: 'flow', name: 'env_only', tenant: true }] },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).shadowedFlows).toEqual([]);
  });

  it('only active rows are read', async () => {
    const d = deployment({
      stored: [storedRow('flow', 'acme_lead_router', null, { state: 'archived' })],
      registry: { items: [{ type: 'flow', name: 'acme_lead_router', packageId: VENDOR }] },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).shadowedFlows).toEqual([]);
  });
});

describe('webhook: a sys_webhook row holding a declared name', () => {
  it('names the row, its organization and the package whose declaration is withheld', async () => {
    const d = deployment({
      webhooks: [
        { id: 'wh_1', name: 'acme_deal_won', organization_id: 'org_tenant' },
        { id: 'wh_2', name: 'tenant_own_hook', organization_id: 'org_tenant' },
      ],
      registry: { items: [{ type: 'webhook', name: 'acme_deal_won', packageId: VENDOR }] },
    });
    const r = await boot(d, 'walled');
    expect(r.report.withheldWebhooks).toEqual([{ name: 'acme_deal_won', packageId: VENDOR, rowId: 'wh_1', organizationId: 'org_tenant' }]);
    expect(errorLines(r).some((m) => m.includes('the declared webhook is withheld for the whole deployment'))).toBe(true);
  });

  // [#31699] A webhook is addressed by (package, name): two packages of two
  // namespaces may each declare one name, and a row holding it withholds both.
  it('[FROM one TO each] two packages declaring the name: one finding per withheld holder, and the remedy names the exact-qualifier address', async () => {
    const d = deployment({
      webhooks: [{ id: 'wh_1', name: 'acme_deal_won', organization_id: 'org_tenant' }],
      registry: { items: [
        { type: 'webhook', name: 'acme_deal_won', packageId: OTHER_VENDOR },
        { type: 'webhook', name: 'acme_deal_won', packageId: VENDOR },
      ] },
    });
    const r = await boot(d, 'walled');
    expect(r.report.withheldWebhooks).toEqual([
      { name: 'acme_deal_won', packageId: OTHER_VENDOR, rowId: 'wh_1', organizationId: 'org_tenant' },
      { name: 'acme_deal_won', packageId: VENDOR, rowId: 'wh_1', organizationId: 'org_tenant' },
    ]);
    // [#33016 nit 2] The exact qualifier serves every enabled holder, whatever
    // its namespace; every finding names a package, so no bare-address arm.
    const line = errorLines(r).find((m) => m.includes('sys_webhook row(s) hold the name of a webhook')) ?? '';
    expect(line).toContain('POST /api/v1/security/_activation/webhook/<name>?package=<package>');
    expect(line).not.toContain('names no package');
    expect(line).not.toContain('<namespace>');
  });

  // [#33016 nit 3] The bare artifact lookup answers one holder; a disabled
  // SECOND holder used to get no finding. Each holder is reported, in both
  // registration orders, disabled or not.
  for (const order of [[VENDOR, OTHER_VENDOR], [OTHER_VENDOR, VENDOR]]) {
    it(`[FROM one TO each] registered ${order.join(', ')}, ${order[1]} disabled: each holder's withheld declaration is a finding`, async () => {
      const d = deployment({
        webhooks: [{ id: 'wh_1', name: 'acme_deal_won', organization_id: 'org_tenant' }],
        registry: {
          items: order.map((packageId) => ({ type: 'webhook', name: 'acme_deal_won', packageId })),
          packages: { [order[1]]: { source: 'code', disabled: true } },
        },
      });
      const r = await boot(d, 'walled');
      expect(r.report.withheldWebhooks.map((w) => w.packageId).sort()).toEqual([OTHER_VENDOR, VENDOR].sort());
      // [#33016 S2] The disabled holder's address refuses the switch until it
      // is enabled again: its finding says so, and the line says to enable
      // first. [#33263, record nit N5] The refusal is 404 for a sole holder
      // and 409 beside another (the door's own pins in runtime's
      // `catalog-activation-door.test.ts`); the line said 409 for both.
      expect(r.report.withheldWebhooks.map((w) => [w.packageId, w.packageDisabled ?? false]).sort())
        .toEqual([[order[0], false], [order[1], true]].sort());
      const line = errorLines(r).find((m) => m.includes('sys_webhook row(s) hold the name of a webhook')) ?? '';
      expect(line).toContain('A finding marked packageDisabled names a disabled package');
      expect(line).toContain("(404 while the package is the name's only holder, 409 naming the other holders while another package declares it too)");
      expect(line).not.toContain('answers 409 until');
      expect(line).toContain('enable the package first, then switch it there');
    });
  }

  it('[FROM no finding TO orphan] a webhook switch naming a package that no longer ships the name is an orphan, whichever other package does; its rename is a suspected re-enablement', async () => {
    const d = deployment({
      ledger: [switchedOff('webhook', 'acme_deal_won', VENDOR), switchedOff('webhook', 'acme_deal_won', OTHER_VENDOR)],
      registry: { items: [
        { type: 'webhook', name: 'acme_deal_won', packageId: OTHER_VENDOR },
        { type: 'webhook', name: 'acme_deal_closed', packageId: VENDOR },
      ] },
    });
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect(report.orphans.map((o) => [o.type, o.name, o.packageId])).toEqual([['webhook', 'acme_deal_won', VENDOR]]);
    expect(report.reEnablements.map((r) => [r.name, r.packageId, r.candidates])).toEqual([['acme_deal_won', VENDOR, ['acme_deal_closed']]]);
  });

  // [#31699 round 3, S2] A suspected re-enablement is one of the orphan's
  // package's names no switch covers, covered by (package, name): its own row,
  // or a row naming no package (ADR-0150 D8), never another package's row.
  it('[FROM covered TO a candidate] another package\'s switch of a name covers none of this package\'s; a row naming no package does', async () => {
    const shipping = { items: [
      { type: 'webhook', name: 'acme_deal_closed', packageId: VENDOR },
      { type: 'webhook', name: 'acme_deal_closed', packageId: OTHER_VENDOR },
    ] };
    const byOther = deployment({
      ledger: [switchedOff('webhook', 'acme_deal_won', VENDOR), switchedOff('webhook', 'acme_deal_closed', OTHER_VENDOR)],
      registry: shipping,
    });
    expect((await collectUpgradeImpactFindings(byOther.engine, byOther)).reEnablements.map((r) => [r.name, r.packageId, r.candidates]))
      .toEqual([['acme_deal_won', VENDOR, ['acme_deal_closed']]]);
    const byNone = deployment({
      ledger: [switchedOff('webhook', 'acme_deal_won', VENDOR), switchedOff('webhook', 'acme_deal_closed', null)],
      registry: shipping,
    });
    expect((await collectUpgradeImpactFindings(byNone.engine, byNone)).reEnablements).toEqual([]);
  });

  it('CONTROL — one holder: its switch is no orphan, a switch of another package\'s name it now ships is no candidate', async () => {
    const d = deployment({
      ledger: [switchedOff('webhook', 'acme_deal_won', VENDOR), switchedOff('webhook', 'acme_deal_closed', null)],
      registry: { items: [
        { type: 'webhook', name: 'acme_deal_won', packageId: VENDOR },
        { type: 'webhook', name: 'acme_deal_closed', packageId: VENDOR },
      ] },
    });
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect([report.orphans, report.reEnablements]).toEqual([[], []]);
  });

  it('CONTROL: no package declares the row\'s name — no finding', async () => {
    const d = deployment({ webhooks: [{ id: 'wh_2', name: 'tenant_own_hook', organization_id: 'org_tenant' }] });
    expect((await collectUpgradeImpactFindings(d.engine, d)).withheldWebhooks).toEqual([]);
  });
});

// ── O: the overlay types ─────────────────────────────────────────────────────

describe('overlay: a customization bound to a package that no longer ships the item', () => {
  it('names each orphan; a bundled type\'s member is judged as that member', async () => {
    const d = deployment({
      stored: [
        storedRow('dashboard', 'acme_pipeline', VENDOR),
        storedRow('report', 'acme_revenue', VENDOR),
        storedRow('email_template', 'acme_welcome', VENDOR, { id: 'md_tpl_zh', bundle_member: 'zh-CN' }),
        storedRow('email_template', 'acme_welcome', VENDOR, { id: 'md_tpl_en' }),
      ],
      registry: {
        items: [
          { type: 'dashboard', name: 'acme_pipeline_v2', packageId: VENDOR },
          { type: 'report', name: 'acme_revenue', packageId: VENDOR },
          { type: 'email_template', name: 'acme_welcome', packageId: VENDOR, member: 'en' },
        ],
      },
    });
    const r = await boot(d, 'single');
    expect(r.report.overlayOrphans).toEqual([
      { type: 'dashboard', name: 'acme_pipeline', rowId: `md_dashboard_acme_pipeline_${VENDOR}`, packageId: VENDOR },
      { type: 'email_template', name: 'acme_welcome', member: 'zh-CN', rowId: 'md_tpl_zh', packageId: VENDOR },
    ]);
    expect(errorLines(r).some((m) => m.includes('bound to a package that no longer ships the item'))).toBe(true);
  });

  it('another package shipping the same name does not cover the row: the row is bound to its own package', async () => {
    const d = deployment({
      stored: [storedRow('view', 'acme_board', VENDOR)],
      registry: { items: [{ type: 'view', name: 'acme_board', packageId: OTHER_VENDOR }] },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).overlayOrphans.map((o) => o.name)).toEqual(['acme_board']);
  });

  it('CONTROL: the package still ships it; and rows that are not judged — package-less, authored, unknown or disabled package, not an overlay type', async () => {
    const d = deployment({
      stored: [
        storedRow('view', 'acme_board', VENDOR),
        storedRow('view', 'env_board', null),
        storedRow('view', 'customer_board', AUTHORED),
        storedRow('view', 'mystery_board', 'com.removed.pkg'),
        storedRow('translation', 'zh-CN', 'com.disabled.pkg'),
        storedRow('page', 'acme_home', VENDOR),
      ],
      registry: {
        items: [{ type: 'view', name: 'acme_board', packageId: VENDOR }],
        packages: { 'com.disabled.pkg': { source: 'code', disabled: true } },
      },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).overlayOrphans).toEqual([]);
  });
});

// ── E: the extensions ────────────────────────────────────────────────────────

describe('extension: a field more than one package declares', () => {
  it('the vendor adds a field an extension already declares: the extension\'s is served', async () => {
    const d = deployment({
      registry: {
        objects: [
          { name: 'account', owner: { packageId: VENDOR, fields: ['id', 'name', 'rating'] }, extenders: [{ packageId: AUTHORED, fields: ['rating', 'tier'] }] },
          { name: 'contact', owner: { packageId: VENDOR, fields: ['id', 'email'] }, extenders: [{ packageId: OTHER_VENDOR, fields: ['score'] }, { packageId: AUTHORED, fields: ['score'] }] },
        ],
      },
    });
    const r = await boot(d, 'single');
    expect(r.report.fieldCollisions).toEqual([
      { object: 'account', field: 'rating', declaredBy: [{ packageId: VENDOR, layer: 'own' }, { packageId: AUTHORED, layer: 'extend' }] },
      { object: 'contact', field: 'score', declaredBy: [{ packageId: OTHER_VENDOR, layer: 'extend' }, { packageId: AUTHORED, layer: 'extend' }] },
    ]);
    expect(errorLines(r).some((m) => m.includes('a review item'))).toBe(true);
  });

  it('with a tenant overlay the overlay is the base layer the extension replaces a field of', async () => {
    const d = deployment({
      registry: {
        objects: [{
          name: 'account', owner: { packageId: VENDOR, fields: ['id', 'name'] },
          overlay: { packageId: VENDOR, fields: ['id', 'name', 'region'] }, extenders: [{ packageId: OTHER_VENDOR, fields: ['region'] }],
        }],
      },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).fieldCollisions).toEqual([
      { object: 'account', field: 'region', declaredBy: [{ packageId: VENDOR, layer: 'overlay' }, { packageId: OTHER_VENDOR, layer: 'extend' }] },
    ]);
  });

  it('CONTROL: distinct field names, a package extending its own object, an overlay over the owner — no finding', async () => {
    const d = deployment({
      registry: {
        objects: [
          { name: 'account', owner: { packageId: VENDOR, fields: ['id', 'name'] }, extenders: [{ packageId: AUTHORED, fields: ['tier'] }] },
          { name: 'lead', owner: { packageId: VENDOR, fields: ['id', 'source'] }, extenders: [{ packageId: VENDOR, fields: ['source'] }] },
          { name: 'deal', owner: { packageId: VENDOR, fields: ['id', 'stage'] }, overlay: { fields: ['id', 'stage'] } },
        ],
      },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).fieldCollisions).toEqual([]);
  });
});

describe('extension: a stored object row a package now owns', () => {
  it('a row bound to another package is refused at boot: named with the owner', async () => {
    const d = deployment({
      stored: [storedRow('object', 'invoice', AUTHORED), storedRow('objects', 'account', OTHER_VENDOR)],
      registry: {
        objects: [
          { name: 'invoice', owner: { packageId: VENDOR, fields: ['id'] } },
          { name: 'account', owner: { packageId: VENDOR, fields: ['id'] } },
        ],
      },
    });
    const r = await boot(d, 'single');
    expect(r.report.refusedObjectRows).toEqual([
      { name: 'account', rowId: `md_objects_account_${OTHER_VENDOR}`, packageId: OTHER_VENDOR, ownerPackageId: VENDOR },
      { name: 'invoice', rowId: `md_object_invoice_${AUTHORED}`, packageId: AUTHORED, ownerPackageId: VENDOR },
    ]);
    expect(errorLines(r).some((m) => m.includes('so the row is not served'))).toBe(true);
  });

  it('CONTROL: a row bound to the owner, a package-less overlay (ADR-0005\'s sanctioned shape), an object no package owns — no finding', async () => {
    const d = deployment({
      stored: [storedRow('object', 'account', VENDOR), storedRow('object', 'deal', null), storedRow('object', 'custom_thing', AUTHORED)],
      registry: {
        objects: [
          { name: 'account', owner: { packageId: VENDOR, fields: ['id'] } },
          { name: 'deal', owner: { packageId: VENDOR, fields: ['id'] } },
          { name: 'custom_thing' },
        ],
      },
    });
    expect((await collectUpgradeImpactFindings(d.engine, d)).refusedObjectRows).toEqual([]);
  });
});

describe('extension: a navigation contribution whose group its app no longer has', () => {
  it('names the app, the group, the contributing package and the relocated items', async () => {
    const d = deployment({
      registry: { apps: { crm: [{ app: 'crm', group: 'sales_tools', packageId: OTHER_VENDOR, relocated: ['addon_quotes'] }], setup: [] } },
    });
    const r = await boot(d, 'single');
    expect(r.report.relocatedNavContributions).toEqual([{ app: 'crm', group: 'sales_tools', packageId: OTHER_VENDOR, relocated: ['addon_quotes'] }]);
    expect(errorLines(r).some((m) => m.includes("moved to the app's top level"))).toBe(true);
  });

  it('CONTROL: every contribution found its group — no finding', async () => {
    const d = deployment({ registry: { apps: { crm: [], setup: [] } } });
    expect((await collectUpgradeImpactFindings(d.engine, d)).relocatedNavContributions).toEqual([]);
  });

  it('a registry with no navigation diagnostics names what is absent and judges nothing of it', async () => {
    const d = deployment({});
    const registry = d.fake.registry as any;
    delete registry.getAppNavDiagnostics;
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect(report.absent).toEqual([NAV_DIAGNOSTICS]);
  });
});

// ── Settings ─────────────────────────────────────────────────────────────────

describe('settings: a stored key its namespace no longer declares', () => {
  it('names the store, namespace and key, the row count and the organizations — never a value', async () => {
    const d = deployment({
      settings: [
        { id: 's1', namespace: 'mail', key: 'sender_address', organization_id: 'org_a', value: 'secret-ish' },
        { id: 's2', namespace: 'mail', key: 'sender_address', organization_id: 'org_b' },
        { id: 's3', namespace: 'mail', key: 'sender_address', organization_id: null },
        { id: 's4', namespace: 'mail', key: 'from_address', organization_id: 'org_a' },
        { id: 's5', namespace: 'unregistered_plugin', key: 'anything', organization_id: 'org_a' },
      ],
      platformSettings: [{ id: 'p1', namespace: 'storage', key: 'bucket' }, { id: 'p2', namespace: 'storage', key: 'provider' }],
    });
    const r = await boot(d, 'single');
    expect(r.report.settingOrphans).toEqual([
      { store: 'sys_platform_setting', namespace: 'storage', name: 'bucket', rows: 1, organizations: [] },
      { store: 'sys_setting', namespace: 'mail', name: 'sender_address', rows: 3, organizations: ['org_a', 'org_b'] },
    ]);
    expect(JSON.stringify(r.messaging.emit.mock.calls[0][0])).not.toContain('secret-ish');
    // The value columns are never read.
    for (const find of d.fake.finds.filter((f) => f.object.endsWith('setting'))) {
      expect(find.fields?.some((f) => f.startsWith('value'))).toBe(false);
    }
    expect(errorLines(r).some((m) => m.includes('the stored value is never read'))).toBe(true);
  });

  it('CONTROL: every stored key is declared — no finding; a layout-only specifier with no key declares nothing', async () => {
    const d = deployment({ settings: [{ id: 's4', namespace: 'mail', key: 'from_address', organization_id: 'org_a' }] });
    expect((await collectUpgradeImpactFindings(d.engine, d)).settingOrphans).toEqual([]);
  });

  it('without the settings service nothing of settings is judged, and the absence is named', async () => {
    const d = deployment({ manifests: null, settings: [{ id: 's1', namespace: 'mail', key: 'sender_address' }] });
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect(report.settingOrphans).toEqual([]);
    expect(report.absent).toEqual([SETTINGS_SERVICE]);
    expect(d.fake.finds.some((f) => f.object === 'sys_setting')).toBe(false);
  });
});

// ── A read that did not happen ───────────────────────────────────────────────

describe('a read that did not happen is not "resolves nowhere"', () => {
  for (const store of ['sys_metadata_activation', 'sys_metadata', 'sys_webhook', 'sys_setting'] as const) {
    it(`${store} unreadable: the report stops, names the store, reports no finding and tells nobody`, async () => {
      const d = deployment({
        ledger: [switchedOff('flow', 'acme_gone')],
        settings: [{ id: 's1', namespace: 'mail', key: 'sender_address' }],
      });
      d.fake.failOn = store;
      const r = await boot(d, 'single');
      expect(r.report).toMatchObject({ stopped: 'scan-unreadable', stoppedReading: store, orphans: [], settingOrphans: [] });
      expect(r.delivery.outcome).toBe('stopped');
      expect(r.messaging.emit).not.toHaveBeenCalled();
      expect(r.log.warn.mock.calls.some(([m]) => String(m).includes(`the upgrade impact report stopped: ${store} could not be read`))).toBe(true);
    });
  }

  it('the settings manifests unreadable: the report stops', async () => {
    const d = deployment({});
    const r = await reportUpgradeImpact(d.engine, {
      settings: { listManifests: () => { throw new Error('settings registry broke'); } }, walled: false, logger: logger(),
    });
    expect(r.report).toMatchObject({ stopped: 'settings-unreadable', stoppedError: 'settings registry broke' });
  });

  it('absent stores are named and judge nothing that needs them', async () => {
    const d = deployment({ stores: ['sys_metadata', 'sys_organization', 'sys_user_permission_set'], ledger: [switchedOff('flow', 'acme_gone')] });
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect(report.absent).toEqual(['sys_metadata_activation', 'sys_webhook', 'sys_setting', 'sys_platform_setting']);
    expect(report.orphans).toEqual([]);
  });

  it('an engine with no registry judges no registry class, and still judges the settings', async () => {
    const d = deployment({ registry: null, ledger: [switchedOff('flow', 'acme_gone')], settings: [{ id: 's1', namespace: 'mail', key: 'sender_address' }] });
    const report = await collectUpgradeImpactFindings(d.engine, d);
    expect(report.absent).toEqual([SCHEMA_REGISTRY]);
    expect(report.orphans).toEqual([]);
    expect(report.settingOrphans.map((s) => s.name)).toEqual(['sender_address']);
    expect(d.fake.finds.some((f) => f.object === 'sys_metadata_activation')).toBe(false);
  });
});

describe('the finding set', () => {
  it('an unchanged set has one dedupKey across boots, under its own topic; a changed set has another', async () => {
    const first = await boot(renamedFlow(true), 'single');
    const second = await boot(renamedFlow(true), 'single');
    expect(first.messaging.emit.mock.calls[0][0].dedupKey).toBe(second.messaging.emit.mock.calls[0][0].dedupKey);
    expect(upgradeImpactDedupKey(first.report)).toMatch(/^system\.upgrade_impact:[0-9a-f]{32}$/);
    const changed = await boot(deployment({ ...{ ledger: [switchedOff('flow', 'acme_other_gone')] } }), 'single');
    expect(changed.messaging.emit.mock.calls[0][0].dedupKey).not.toBe(first.messaging.emit.mock.calls[0][0].dedupKey);
  });

  it('it writes nothing: the engine double offers no write verb and none is asked for', async () => {
    const d = deployment({ ledger: [switchedOff('flow', 'acme_gone')] });
    await boot(d, 'single');
    expect(Object.keys(d.engine).sort()).toEqual(['find', 'getObject', 'registry']);
  });
});

// [#40531] The notice an administrator reads: each item listed itself with the
// step it suggests, plainly saying so when none needs their action, and bounded.
describe('[#40531] the upgrade impact notice', () => {
  const report = (over: Partial<UpgradeImpactReport>): UpgradeImpactReport => ({
    orphans: [], reEnablements: [], sharedActionSwitches: [], shadowedFlows: [], withheldWebhooks: [],
    overlayOrphans: [], fieldCollisions: [], refusedObjectRows: [], relocatedNavContributions: [], settingOrphans: [],
    absent: [], ...over,
  });

  it('a switch that covers nothing and has no effect: the notice says nothing needs the administrator\'s action', () => {
    const notice = upgradeImpactNotice(report({
      orphans: [{ type: 'action', name: 'old_convert', packageId: 'com.acme', switchedOff: false }],
    }));
    expect(notice.keyedText.bodyKey).toBe('messages.securityUpgradeImpactNoticeBodyNoAction');
    expect(notice.body).toBe('A package upgrade removed items your customizations name. Nothing was changed, and nothing '
      + "here needs your action:\n• Action 'old_convert': its switch names an item no installed package ships any more "
      + 'and has no effect. No action is needed.');
  });

  it('CONTROL: a switched-off orphan asks for a review, so the body asks for action', () => {
    const notice = upgradeImpactNotice(report({
      orphans: [{ type: 'flow', name: 'old_router', packageId: 'com.acme', switchedOff: true }],
    }));
    expect(notice.keyedText.bodyKey).toBe('messages.securityUpgradeImpactNoticeBody');
    expect(notice.body).not.toContain('server log');
  });

  it(`lists at most ${UPGRADE_IMPACT_NOTICE_LISTED_LIMIT} items, then says how many more and where they are`, () => {
    const settingOrphans = Array.from({ length: UPGRADE_IMPACT_NOTICE_LISTED_LIMIT + 5 }, (_, i) => ({
      store: 'sys_setting' as const, namespace: 'mail', name: `key_${i}`, rows: 1, organizations: [],
    }));
    const notice = upgradeImpactNotice(report({ settingOrphans }));
    const list = notice.keyedText.params.findings.list;
    expect(list).toHaveLength(UPGRADE_IMPACT_NOTICE_LISTED_LIMIT + 1);
    expect(list.at(-1)).toMatchObject({ key: 'messages.securityUpgradeImpactItemMore', params: { count: '5' } });
    expect(notice.body.split('\n').at(-1)).toBe('• 5 more item(s) are not listed here; the full list is in this '
      + "notification's event under Setup › Notifications › Notification Events.");
  });

  // [#40531] The cap line names the Setup path an administrator can follow:
  // each segment is the served label of the Setup app, of group_notifications,
  // and of nav_notification_events in that locale's pack.
  it('zh-CN: the cap line names 系统设置 › 消息通知 › 通知事件', () => {
    expect(zhCNUpgradeReportTopicMessages.securityUpgradeImpactItemMore)
      .toBe('另有 {{count}} 项未在此列出；完整列表见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。');
  });
});
