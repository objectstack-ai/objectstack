// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24447] The upgrade impact report as `SecurityPlugin` wires it: a REAL
 * `ObjectQL` engine over the SQL driver, two code packages registered through
 * the engine's own manifest path (so every artifact carries the stamps a boot
 * gives it), the real plugin started on it, and the boot
 * handlers the plugin registered fired by the test, through the after-boot
 * queue the report waits in. The ledger rows, the stored
 * metadata rows, the webhook row and the setting row are real rows; the
 * registry is the engine's; `messaging` and `settings` are the services the
 * plugin looks up by name.
 *
 * Pins the acceptance end to end, every class at once: the vendor package
 * after its upgrade (a flow renamed, a dashboard renamed, an action added to a
 * second object, a webhook and an object declared under names the customer
 * holds, a field an extension already declares, a navigation group dropped, a
 * settings key renamed) reaches the administrator under `single` and the
 * operator alone under a wall; the same customer state before the upgrade
 * (CONTROL) raises nothing.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { isObjectLessActionKey, ObjectQL, standaloneActionOwnerKey } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject, SysMetadataAuditObject,
} from '@objectstack/metadata-core';
import { afterBootSettled, createLogger, resetPlatformAdminEmailMemo } from '@objectstack/core';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysMetadataActivation, SysPlatformSetting, SysSetting } from '@objectstack/platform-objects/system';

import { SecurityPlugin } from './security-plugin.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { interpolate, NotificationTextRenderer } from '@objectstack/service-messaging';
import { FileI18nAdapter } from '@objectstack/service-i18n';
import { SecurityTranslations } from './translations/index.js';
import { UPGRADE_IMPACT_TOPIC, collectUpgradeImpactFindings } from './upgrade-impact-report.js';
import { UPGRADE_REPORT_NOTIFICATION_TOPICS } from './upgrade-report-notification-topics.js';
import { expectDeclaredVariablesRender } from './upgrade-report-topic-variables.testkit.js';

const SYS = { isSystem: true } as const;
const POSTURE_ENV = 'OS_TENANCY_POSTURE';
const OWNER_ENV = 'OS_PLATFORM_OWNER_EMAIL';
const OPERATOR = 'operator@u3.example';
const VENDOR = 'com.acme.u3';
const ADDON = 'com.acme.u3addon';
const CUSTOMER = 'app.u3_customer';
const DEFAULT_ORG = 'org_u3_default';

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env[POSTURE_ENV];
  delete process.env[OWNER_ENV];
  resetPlatformAdminEmailMemo();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** A minimal `sys_webhook`: plugin-webhooks is not a dependency of this package, and the report reads two columns. */
const SysWebhookStub = { name: 'sys_webhook', label: 'Webhook', fields: { name: { type: 'text', label: 'Name' } } };

const text = (label: string) => ({ type: 'text', label });
const action = (name: string) => ({ name, label: name, type: 'script', target: 'noop' });

/** The vendor package, before or after its upgrade. */
function vendorManifest(upgraded: boolean) {
  return {
    id: VENDOR, name: 'u3_vendor', version: upgraded ? '2.0.0' : '1.0.0', type: 'app', scope: 'system',
    objects: [
      { name: 'u3_account', label: 'Account', fields: { title: text('Title'), ...(upgraded ? { rating: text('Rating') } : {}) } },
      { name: 'u3_lead', label: 'Lead', fields: { title: text('Title') }, actions: [action('u3_convert')] },
      { name: 'u3_contact', label: 'Contact', fields: { title: text('Title') }, actions: upgraded ? [action('u3_convert')] : [] },
      ...(upgraded ? [{ name: 'u3_invoice', label: 'Invoice', fields: { title: text('Title') } }] : []),
    ],
    flows: [
      { name: upgraded ? 'u3_lead_routing' : 'u3_lead_router', label: 'Route', type: 'autolaunched', nodes: [], edges: [] },
      { name: 'u3_nightly', label: 'Nightly', type: 'autolaunched', nodes: [], edges: [] },
    ],
    dashboards: [{ name: upgraded ? 'u3_pipeline_v2' : 'u3_pipeline', label: 'Pipeline', widgets: [] }],
    webhooks: upgraded ? [{ name: 'u3_deal_won', object: 'u3_lead', url: 'https://hooks.u3.example/won', triggers: ['create'] }] : [],
    apps: [{
      name: 'u3_crm', label: 'CRM',
      navigation: upgraded ? [] : [{ id: 'u3_tools', type: 'group', label: 'Tools', children: [] }],
    }],
  };
}

/** The add-on: an extension of the vendor's account, and a navigation contribution into its app. */
const ADDON_MANIFEST = {
  id: ADDON, name: 'u3_addon', version: '1.0.0', type: 'app', scope: 'system',
  objectExtensions: [{ extend: 'u3_account', fields: { rating: text('Addon rating') } }],
  navigationContributions: [{ app: 'u3_crm', group: 'u3_tools', items: [{ id: 'u3_addon_quotes', type: 'url', label: 'Quotes', url: '/quotes' }] }],
};

const APP = 'u3_crm';
const TOOLS_GROUP = { id: 'u3_tools', type: 'group', label: 'Tools', children: [] };

/**
 * [#43361] A deployment whose apps vary: what the add-on declares, an app of
 * the shipped name, and whether that app reaches the registry before the
 * vendor's or after it. The listing, and so the reads that raise the
 * navigation diagnostics, follow that order.
 */
interface AppSetup {
  /**
   * The navigation of an app stored under the shipped name in the customer's
   * own package. It stands beside the shipped app when the two packages
   * declare two namespaces (ADR-0150 D2), so each declares one.
   */
  own?: { navigation: unknown[]; loaded: 'before the vendor' | 'after the vendor' };
  /** The add-on's declared dependencies. */
  addonDependencies?: Record<string, string>;
  /** Code packages registered after the add-on. */
  morePackages?: Array<Record<string, unknown>>;
  disabled?: string[];
  /** [#44069] An action or flow stored in the environment and switched off. */
  switchedOffOwn?: { type: 'action' | 'flow'; body: Record<string, unknown>; kept: OwnItemKept };
}

/**
 * [#44069] Where the environment keeps an item it wrote: in no package, or in
 * its customization package, which is enabled, disabled, uninstalled through
 * the protocol's own verb, or not registered here while its rows are stored.
 */
type OwnItemKept = 'no package' | 'enabled package' | 'disabled package' | 'uninstalled package' | 'unregistered package';
const OWN_ITEM = 'u3own_item';
const OWN_PACKAGE = { id: CUSTOMER, name: 'u3_customer', namespace: 'u3own', version: '1.0.0', type: 'app' };

/** Store the item (and an object beside it) and load it as a boot does, through the protocol's hydration. */
async function loadSwitchedOffOwn(engine: ObjectQL, protocol: ObjectStackProtocolImplementation, own: NonNullable<AppSetup['switchedOffOwn']>) {
  const registry = (engine as any).registry;
  const packageId = own.kept === 'no package' ? null : CUSTOMER;
  if (packageId !== null && own.kept !== 'unregistered package') registry.installPackage(OWN_PACKAGE, 'authored');
  for (const [type, name, body] of [
    ['object', 'u3own_note', { label: 'Note', fields: { title: text('Title') } }], [own.type, OWN_ITEM, own.body],
  ] as const) {
    await engine.insert('sys_metadata', {
      id: `md_${name}`, type, name, package_id: packageId, state: 'active', scope: 'platform', metadata: JSON.stringify({ name, ...body }),
    }, { context: SYS } as any);
  }
  expect(await protocol.loadMetaFromDb()).toMatchObject({ loaded: 2, errors: 0 });
  if (own.kept === 'disabled package') registry.disablePackage(CUSTOMER);
  if (own.kept === 'uninstalled package') await protocol.deletePackage({ packageId: CUSTOMER } as any);
  await engine.insert('sys_metadata_activation', {
    id: 'act_u3_own', metadata_type: own.type, name: OWN_ITEM, package_id: packageId, active: false,
  }, { context: SYS } as any);
}

/** Store the own app and load it as a boot does, through the protocol's hydration. */
async function loadOwnApp(engine: ObjectQL, protocol: ObjectStackProtocolImplementation, navigation: unknown[]) {
  (engine as any).registry.installPackage(OWN_PACKAGE, 'authored');
  await engine.insert('sys_metadata', {
    id: 'md_u3_app', type: 'app', name: APP, package_id: CUSTOMER, state: 'active', scope: 'platform',
    metadata: JSON.stringify({ name: APP, label: 'Own CRM', navigation }),
  }, { context: SYS } as any);
  await protocol.loadMetaFromDb();
}

async function boot(posture: 'single' | 'isolated', upgraded: boolean, setup: AppSetup = {}) {
  const walled = posture !== 'single';
  if (walled) process.env[POSTURE_ENV] = posture;
  process.env[OWNER_ENV] = OPERATOR;
  resetPlatformAdminEmailMemo();

  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.upgrade-impact-report', name: 'Upgrade impact report', version: '1.0.0',
    type: 'plugin', scope: 'system',
    objects: [
      SysOrganization, SysUser, SysMember, SysUserPermissionSet, SysMetadataActivation, SysSetting, SysPlatformSetting,
      SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject, SysMetadataAuditObject, SysWebhookStub,
    ],
  } as any);
  engines.push(engine);
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), undefined);
  if (setup.own?.loaded === 'before the vendor') {
    await engine.syncSchemas();
    await loadOwnApp(engine, protocol, setup.own.navigation);
  }
  engine.registerApp({ ...vendorManifest(upgraded), ...(setup.own ? { namespace: 'u3' } : {}) } as any);
  engine.registerApp({ ...ADDON_MANIFEST, ...(setup.addonDependencies ? { dependencies: setup.addonDependencies } : {}) } as any);
  for (const manifest of setup.morePackages ?? []) engine.registerApp(manifest as any);
  await engine.syncSchemas();
  if (setup.own?.loaded === 'after the vendor') await loadOwnApp(engine, protocol, setup.own.navigation);
  if (setup.switchedOffOwn) await loadSwitchedOffOwn(engine, protocol, setup.switchedOffOwn);
  for (const id of setup.disabled ?? []) (engine as any).registry.disablePackage(id);

  const metadata = { get: async () => null, list: async () => [] };
  const emit = vi.fn(async () => ({ notificationId: 'n1' }));
  // The settings registry after (or before) the upgrade renamed `sender_address`.
  const settings = {
    listManifests: () => [{ namespace: 'mail', specifiers: [{ key: upgraded ? 'from_address' : 'sender_address', type: 'text' }] }],
  };
  const services: Record<string, unknown> = {
    // [ADR-0150 D2] The plugin's own package and permission sets, as a booted
    // kernel's `registerApp` holds them: `admin_full_access` is the platform's
    // (the `sys` namespace), so a grant of it names a platform administrator.
    manifest: { register: vi.fn((m: { id: string; namespace?: string; version?: string; type?: string; name?: string; permissions?: Array<Record<string, unknown>> }) => {
      (engine as any).registry.installPackage({ id: m.id, namespace: m.namespace, version: m.version, type: m.type, name: m.name }, 'code');
      for (const ps of m.permissions ?? []) (engine as any).registry.registerItem('permission', structuredClone(ps), 'name', m.id);
    }) },
    objectql: engine,
    // The kernel this stands in for composes SecurityPlugin, so it carries an
    // enforcing sharing service (the sharing floor reads only this flag).
    sharing: { byIdWriteGateInstalled: true },
    metadata,
    protocol,
    messaging: { emit },
    settings,
    sharingRules: { listDeclaredRules: async () => [] },
    ...(walled ? { 'org-scoping': { name: 'com.objectstack.org-scoping' }, tenancy: { posture } } : {}),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const hooks = new Map<string, Array<() => Promise<unknown>>>();
  const ctx: any = {
    logger,
    hook: (event: string, handler: () => Promise<unknown>) => {
      if (!hooks.has(event)) hooks.set(event, []);
      hooks.get(event)!.push(handler);
    },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx);
  await plugin.start(ctx);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);

  // The customer's state, written before the upgrade and the same in both runs.
  await engine.insert('sys_organization', { id: DEFAULT_ORG, name: 'Default', slug: 'default' }, { context: SYS } as any);
  await engine.insert('sys_user_permission_set', {
    id: 'g_u3_admin', user_id: 'usr_u3_admin', permission_set: 'admin_full_access', organization_id: DEFAULT_ORG,
  }, { context: { isSystem: true, tenantId: DEFAULT_ORG } } as any);
  for (const row of [
    { id: 'act_u3_flow', metadata_type: 'flow', name: 'u3_lead_router', package_id: VENDOR, active: false },
    { id: 'act_u3_action', metadata_type: 'action', name: 'u3_convert', package_id: VENDOR, active: false },
  ]) await engine.insert('sys_metadata_activation', row, { context: SYS } as any);
  for (const row of [
    { id: 'md_u3_dashboard', type: 'dashboard', name: 'u3_pipeline', package_id: VENDOR, metadata: '{}' },
    { id: 'md_u3_flow', type: 'flow', name: 'u3_lead_routing', package_id: null, metadata: '{}' },
    { id: 'md_u3_object', type: 'object', name: 'u3_invoice', package_id: CUSTOMER, metadata: '{}' },
  ]) await engine.insert('sys_metadata', { ...row, state: 'active', scope: 'platform' }, { context: SYS } as any);
  await engine.insert('sys_webhook', { id: 'wh_u3', name: 'u3_deal_won' }, { context: { isSystem: true, tenantId: DEFAULT_ORG } } as any);
  await engine.insert('sys_setting', {
    id: 'set_u3', namespace: 'mail', key: 'sender_address', scope: 'tenant', organization_id: DEFAULT_ORG, value: '"ops@u3.example"',
  }, { context: { isSystem: true, tenantId: DEFAULT_ORG } } as any);

  for (const handler of hooks.get('kernel:bootstrapped') ?? []) await handler();
  // The reports are handed to the after-boot queue, which opens here.
  for (const handler of hooks.get('kernel:listening') ?? []) await handler();
  await afterBootSettled(ctx);
  const upgradeInput = (emit.mock.calls as any[]).map(([input]) => input).find((input) => input.topic === UPGRADE_IMPACT_TOPIC);
  return { emit, logger, upgradeInput, engine };
}

const lines = (logger: { error: { mock: { calls: any[] } } }) => logger.error.mock.calls.map(([m]: any[]) => String(m));

/** The error lines replayed through the core logger, as a deployment writes them — redaction included. */
function written(logger: { error: { mock: { calls: any[] } } }): string[] {
  const out: string[] = [];
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: any) => (out.push(String(chunk)), true));
  try {
    const core = createLogger({ format: 'json' });
    for (const [message, error, meta] of logger.error.mock.calls) core.error(message, error, meta);
  } finally {
    stderr.mockRestore();
  }
  return out;
}

describe('[#24447] the upgrade impact report, wired after the boot', () => {
  it('single: the upgrade\'s every non-access impact reaches the administrator, under its own topic', async () => {
    const { upgradeInput, logger } = await boot('single', true);
    expect(upgradeInput).toBeDefined();
    expect({ severity: upgradeInput.severity, audience: upgradeInput.audience, organizationId: upgradeInput.organizationId })
      .toEqual({ severity: 'warning', audience: [OPERATOR, 'usr_u3_admin'], organizationId: DEFAULT_ORG });
    const findings = upgradeInput.payload.findings;
    expect(findings.reEnablements).toEqual([
      { type: 'flow', name: 'u3_lead_router', packageId: VENDOR, candidates: ['u3_lead_routing', 'u3_nightly'] },
    ]);
    expect(findings.sharedActionSwitches).toEqual([{ name: 'u3_convert', packageId: VENDOR, objects: ['u3_contact', 'u3_lead'] }]);
    expect(findings.shadowedFlows).toEqual([{ name: 'u3_lead_routing', rowId: 'md_u3_flow', rowPackageId: null, packageId: VENDOR }]);
    expect(findings.withheldWebhooks).toEqual([{ name: 'u3_deal_won', packageId: VENDOR, rowId: 'wh_u3', organizationId: DEFAULT_ORG }]);
    expect(findings.overlayOrphans).toEqual([{ type: 'dashboard', name: 'u3_pipeline', rowId: 'md_u3_dashboard', packageId: VENDOR }]);
    expect(findings.fieldCollisions).toEqual([{
      object: 'u3_account', field: 'rating', declaredBy: [{ packageId: VENDOR, layer: 'own' }, { packageId: ADDON, layer: 'extend' }],
    }]);
    expect(findings.refusedObjectRows).toEqual([{ name: 'u3_invoice', rowId: 'md_u3_object', packageId: CUSTOMER, ownerPackageId: VENDOR }]);
    expect(findings.relocatedNavContributions).toEqual([{ app: 'u3_crm', group: 'u3_tools', packageId: ADDON, relocated: ['u3_addon_quotes'] }]);
    expect(findings.settingOrphans).toEqual([{ store: 'sys_setting', namespace: 'mail', name: 'sender_address', rows: 1, organizations: [DEFAULT_ORG] }]);
    expect(JSON.stringify(upgradeInput)).not.toContain('ops@u3.example');
    expect(lines(logger).filter((m) => m.startsWith('[security] upgrade impact:'))).toHaveLength(9);
  });

  it('[#39646] every variable the topic declares renders against the payload this report sent', async () => {
    const { upgradeInput } = await boot('single', true);
    expectDeclaredVariablesRender(UPGRADE_REPORT_NOTIFICATION_TOPICS.find((d) => d.topic === UPGRADE_IMPACT_TOPIC)!, upgradeInput.payload, interpolate);
    expect(upgradeInput.payload.counts.settingOrphans).toBe(1);
  });

  // [#40531] The notice an administrator reads lists each affected item
  // itself, in their language, rendered the way the messaging service renders
  // it at delivery (`keyedText` through its own renderer, over this package's
  // own bundle), and never points to the server log.
  it('[#40531] the notice lists every item with its step, in each console locale, and names no server log', async () => {
    const { upgradeInput } = await boot('single', true);
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    for (const [locale, data] of Object.entries(SecurityTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
    const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as never });
    const literal = { title: upgradeInput.payload.title, body: upgradeInput.payload.body };
    const rendered = (locale: string) => renderer.render(upgradeInput.keyedText, literal, locale);
    const ITEMS = ['u3_lead_router', 'u3_convert', 'u3_lead_routing', 'u3_deal_won', 'u3_pipeline', 'rating', 'u3_invoice',
      'u3_tools', 'mail.sender_address'];

    // The literal English is the `en` catalog rendered: one text whichever path delivered it.
    expect(rendered('en')).toEqual(literal);
    expect(literal.title).toBe('An upgrade changed what your customizations cover');
    for (const locale of ['en', 'zh-CN', 'ja-JP', 'es-ES']) {
      const { title, body } = rendered(locale);
      const lines = body.split('\n');
      expect(lines.slice(1), locale).toHaveLength(ITEMS.length);
      ITEMS.forEach((item, i) => expect(lines[i + 1], `${locale} item ${i}`).toContain(item));
      expect(body, locale).not.toMatch(/server log|\[security\]|日志|ログ|registro del servidor/);
      if (locale !== 'en') {
        expect(title, locale).not.toBe(literal.title);
        expect(body, locale).not.toContain('Nothing was changed');
      }
    }
    const zh = rendered('zh-CN');
    expect(zh.title).toBe('升级改变了你的自定义内容所覆盖的范围');
    expect(zh.body.split('\n')[0]).toBe('软件包升级重命名、移除了你的自定义内容所指向的项，或与其同名冲突。系统未做任何更改。请逐项查看下列内容，并按建议处理：');
    expect(zh.body.split('\n')).toContain('• 流程「u3_lead_routing」：此处存储的流程与软件包 com.acme.u3 提供的流程同名，因此运行的是软件包中的流程，'
      + '存储的流程永远不会运行。请把存储的流程另存为新名称；如果软件包中的流程不应运行，请将其停用。');
  });

  it('the logged findings keep every value through the core logger\'s redaction — a setting key is named, not hidden', async () => {
    const { logger } = await boot('single', true);
    const out = written(logger).filter((l) => l.includes('[security] upgrade impact:'));
    expect(out).toHaveLength(9);
    expect(out.filter((l) => l.includes('***REDACTED***'))).toEqual([]);
    expect(out.find((l) => l.includes('stored setting key(s)'))).toContain('"name":"sender_address"');
  });

  it('isolated: the same findings are raised to the operator alone, in the log — no upgrade impact notification', async () => {
    const { upgradeInput, logger } = await boot('isolated', true);
    expect(upgradeInput).toBeUndefined();
    const operator = logger.error.mock.calls.find(([m]: any[]) => String(m).includes('the upgrade impact findings above are deployment-level'));
    expect(operator?.[2]?.operators).toEqual([OPERATOR]);
    expect(lines(logger).filter((m) => m.startsWith('[security] upgrade impact:'))).toHaveLength(9);
  });

  for (const posture of ['single', 'isolated'] as const) {
    it(`${posture} CONTROL: the same customer state before the upgrade — nothing raised, one clean line`, async () => {
      const { upgradeInput, logger } = await boot(posture, false);
      expect(upgradeInput).toBeUndefined();
      expect(lines(logger).filter((m) => m.includes('upgrade impact'))).toEqual([]);
      expect(logger.info.mock.calls.some(([m]: any[]) => String(m).includes('[security] upgrade impact report: every flow'))).toBe(true);
    });
  }
});

// [#43361] The registry keeps a relocated contribution by app NAME, and merges
// a contribution into every app of the name. The report answers for the app the
// entry was added to, once, whatever other app of the name the environment holds.
describe('[#43361] a relocated navigation entry is reported once, for the app it was added to', () => {
  const ROW = { app: APP, group: 'u3_tools', packageId: ADDON, relocated: ['u3_addon_quotes'] };
  const relocated = ({ upgradeInput, logger }: Awaited<ReturnType<typeof boot>>) => {
    // No notice is an answer only when the report ran to its end and says it found nothing.
    if (!upgradeInput) {
      expect(logger.info.mock.calls.some(([m]: any[]) => String(m).includes('[security] upgrade impact report: every flow'))).toBe(true);
      return { rows: [], count: 0 };
    }
    return { rows: upgradeInput.payload.findings.relocatedNavContributions, count: upgradeInput.payload.counts.relocatedNavContributions };
  };
  const listedApps = (engine: ObjectQL) => ((engine as any).registry.listItems('app') as any[])
    .filter((app) => app.name === APP).map((app) => app._packageId);
  const LOADED = ['before the vendor', 'after the vendor'] as const;

  for (const upgraded of [true, false]) {
    const vendor = upgraded ? 'vendor upgraded, the group is gone' : 'vendor not upgraded, the group is there';
    const expected = upgraded ? { rows: [ROW], count: 1 } : { rows: [], count: 0 };

    it(`${vendor}; no own app`, async () => {
      const r = await boot('single', upgraded);
      expect(listedApps(r.engine)).toEqual([VENDOR]);
      expect(relocated(r)).toEqual(expected);
    });

    for (const [own, navigation] of [['without', []], ['with', [TOOLS_GROUP]]] as const) {
      for (const loaded of LOADED) {
        it(`${vendor}; an own app ${own} the group, loaded ${loaded}`, async () => {
          const r = await boot('single', upgraded, { own: { navigation: [...navigation], loaded } });
          expect(listedApps(r.engine)).toEqual(loaded === 'before the vendor' ? [CUSTOMER, VENDOR] : [VENDOR, CUSTOMER]);
          expect(relocated(r)).toEqual(expected);
        });
      }
    }
  }

  // Which app an entry was added to, beyond the six cells: the one rule for a
  // bare name (ADR-0150 D3) asked from the package that added it.
  const RIVAL = 'com.beta.u3rival';
  const rival = (navigation: unknown[]) => ({
    id: RIVAL, name: 'u3_rival', namespace: 'u3rival', version: '1.0.0', type: 'app', scope: 'system',
    apps: [{ name: APP, label: 'Rival CRM', navigation }],
  });
  const OWN = { navigation: [], loaded: 'after the vendor' as const };

  it('two vendor packages ship the name: the app the add-on declares a dependency on answers', async () => {
    const declared = { addonDependencies: { [VENDOR]: '^1.0.0' } };
    const kept = await boot('single', false, { ...declared, morePackages: [rival([])] });
    expect(listedApps(kept.engine)).toEqual([VENDOR, RIVAL]);
    expect(relocated(kept)).toEqual({ rows: [], count: 0 });
    expect(relocated(await boot('single', true, { ...declared, morePackages: [rival([TOOLS_GROUP])] }))).toEqual({ rows: [ROW], count: 1 });
  });

  it('two vendor packages ship the name and the add-on declares neither: one row while either app lacks the group', async () => {
    expect(relocated(await boot('single', false, { morePackages: [rival([])], own: OWN }))).toEqual({ rows: [ROW], count: 1 });
    expect(relocated(await boot('single', false, { morePackages: [rival([TOOLS_GROUP])], own: OWN }))).toEqual({ rows: [], count: 0 });
  });

  it('an add-on that declares the customer\'s own package is answered for the own app', async () => {
    const declared = { addonDependencies: { [CUSTOMER]: '*' }, own: OWN };
    expect(relocated(await boot('single', false, declared))).toEqual({ rows: [ROW], count: 1 });
    expect(relocated(await boot('single', true, { ...declared, own: { ...OWN, navigation: [TOOLS_GROUP] } }))).toEqual({ rows: [], count: 0 });
  });

  it('a disabled vendor package: its entry is not reported against the own app that is left', async () => {
    const r = await boot('single', false, { own: OWN, disabled: [VENDOR] });
    expect(listedApps(r.engine)).toEqual([CUSTOMER]);
    expect(relocated(r)).toEqual({ rows: [], count: 0 });
  });
});

// [#43760] The one ledger row of a name stops every action of the name, one
// that belongs to no object included. Read through the engine's own registry,
// which lists a standalone action that names an object inside that object.
describe('[#43760] a switched-off name that an action on no object uses too', () => {
  const EXTRA = 'com.acme.u3extra';
  const extra = (...actions: Array<Record<string, unknown>>) => ({
    id: EXTRA, name: 'u3_extra', namespace: 'u3extra', version: '1.0.0', type: 'app', scope: 'system', actions,
  });
  /** Before its upgrade the vendor has the name on `u3_lead` alone. */
  const found = async (upgraded: boolean, setup: AppSetup) => {
    const { upgradeInput, engine } = await boot('single', upgraded, setup);
    return { rows: upgradeInput?.payload.findings.sharedActionSwitches ?? [], upgradeInput, engine };
  };
  const ROW = { name: 'u3_convert', packageId: VENDOR, objects: ['u3_lead'], onNoObject: true };

  it('one object and no object: the administrator is told, in each language, with no internal word', async () => {
    const { rows, upgradeInput } = await found(false, { morePackages: [extra(action('u3_convert'))] });
    expect(rows).toEqual([ROW]);
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    for (const [locale, data] of Object.entries(SecurityTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
    const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as never });
    const literal = { title: upgradeInput.payload.title, body: upgradeInput.payload.body };
    const read = (locale: string) => renderer.render(upgradeInput.keyedText, literal, locale).body.split('\n').find((l: string) => l.includes('u3_convert'))!;
    expect(read('en')).toBe("• Action 'u3_convert': you switched it off, and the name is now used on u3_lead and also by an action that belongs to no "
      + 'object, so the one switch turns all of them off. If only one was meant, switch it back on and ask the package publishers for '
      + 'distinct action names. Until the names differ, one of them cannot be switched off alone.');
    for (const locale of Object.keys(SecurityTranslations)) {
      expect(read(locale), locale).toContain('u3_lead');
      expect(read(locale), locale).not.toMatch(/\{\{|global|standalone/i);
      if (locale !== 'en') expect(read(locale), locale).not.toBe(read('en'));
    }
  });

  it('two objects and no object: all are named', async () => {
    expect((await found(true, { morePackages: [extra(action('u3_convert'))] })).rows).toEqual([{ ...ROW, objects: ['u3_contact', 'u3_lead'] }]);
  });

  it('a standalone action that names an object is counted as that object, once', async () => {
    expect((await found(false, { morePackages: [extra({ ...action('u3_convert'), objectName: 'u3_contact' })] })).rows)
      .toEqual([{ name: 'u3_convert', packageId: VENDOR, objects: ['u3_contact', 'u3_lead'] }]);
    expect((await found(false, { morePackages: [extra({ ...action('u3_convert'), objectName: 'u3_lead' })] })).rows).toEqual([]);
  });

  it('CONTROL: one object alone, and a disabled package\'s action on no object, or on its own object, raise nothing', async () => {
    expect((await found(false, {})).rows).toEqual([]);
    expect((await found(false, { morePackages: [extra(action('u3_convert'))], disabled: [EXTRA] })).rows).toEqual([]);
    const own = { ...extra(), objects: [{ name: 'u3extra_x', label: 'X', fields: { title: text('Title') }, actions: [action('u3_convert')] }] };
    expect((await found(false, { morePackages: [own] })).rows).toEqual([{ name: 'u3_convert', packageId: VENDOR, objects: ['u3_lead', 'u3extra_x'] }]);
    expect((await found(false, { morePackages: [own], disabled: [EXTRA] })).rows).toEqual([]);
  });

  it('an action on no object that launches into a disabled package is not served, so it does not count', async () => {
    const GONE = 'com.acme.u3gone';
    const gone = { ...extra(), id: GONE, name: 'u3_gone', namespace: 'u3gone', objects: [{ name: 'u3gone_x', label: 'X', fields: { title: text('Title') } }] };
    const launching = extra({ ...action('u3_convert'), params: [{ name: 'p', label: 'P', objectOverride: 'u3gone_x', field: 'title' }] });
    expect((await found(false, { morePackages: [gone, launching] })).rows).toEqual([ROW]);
    expect((await found(false, { morePackages: [gone, launching], disabled: [GONE] })).rows).toEqual([]);
  });

  it('"no object" is the engine\'s own reading of an action\'s object', async () => {
    const cases = [{}, { objectName: '' }, { objectName: 'global' }, { objectName: '*' }, { object: 'global' }, { objectName: '', object: 'u3_note' },
      { objectName: 'u3_note' }, { object: 'u3_note' }, { objectName: 'global', object: 'u3_note' }];
    for (const bound of cases) {
      const { engine } = await boot('single', false, {});
      const item = { ...action('u3_convert'), ...bound };
      (engine as any).registry.registerItem('action', item, 'name');
      const report = await collectUpgradeImpactFindings(engine as never);
      expect(report.sharedActionSwitches, JSON.stringify(bound)).toEqual(isObjectLessActionKey(standaloneActionOwnerKey(item)) ? [ROW] : []);
    }
  });
});

// [#44069] A switch is a leftover only when nothing this server has bears its
// name. An action on no object is in no object's `actions`, and a flow in none
// either, so the registry is asked for the name itself.
describe('[#44069] a switched-off action or flow the environment wrote is no leftover', () => {
  const script = { label: 'Own', type: 'script', target: 'noop' };
  const BODIES = {
    'an action on no object': { type: 'action', body: script },
    'an action on a shipped object': { type: 'action', body: { ...script, objectName: 'u3_lead' } },
    'an action on an own object': { type: 'action', body: { ...script, objectName: 'u3own_note' } },
    'a flow': { type: 'flow', body: { label: 'Own', type: 'autolaunched', nodes: [], edges: [] } },
  } as const;
  const HAS_THE_ITEM: Record<OwnItemKept, boolean> = {
    'no package': true, 'enabled package': true, 'disabled package': true, 'unregistered package': true, 'uninstalled package': false,
  };

  for (const [what, item] of Object.entries(BODIES)) {
    for (const kept of Object.keys(HAS_THE_ITEM) as OwnItemKept[]) {
      it(`${what}, ${kept}: ${HAS_THE_ITEM[kept] ? 'nobody is told' : 'the switch is a leftover'}`, async () => {
        const { upgradeInput, engine, logger } = await boot('single', false, { switchedOffOwn: { ...item, kept } });
        const held = (engine as any).registry.listItems(item.type, undefined, { includeDisabledPackages: true }) as any[];
        expect(held.some((i) => i.name === OWN_ITEM)).toBe(HAS_THE_ITEM[kept]);
        if (HAS_THE_ITEM[kept]) {
          expect(upgradeInput).toBeUndefined();
          expect(logger.info.mock.calls.some(([m]: any[]) => String(m).includes('[security] upgrade impact report: every flow'))).toBe(true);
          return;
        }
        expect(upgradeInput.payload.findings.orphans).toEqual([{ type: item.type, name: OWN_ITEM, packageId: CUSTOMER, switchedOff: true }]);
        expect(upgradeInput.payload.body).toContain(`'${OWN_ITEM}': you switched it off, and no installed package ships it any more`);
      });
    }
  }
});
