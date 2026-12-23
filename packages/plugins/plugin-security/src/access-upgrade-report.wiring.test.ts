// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §6 wall 3] The access upgrade report as `SecurityPlugin` wires it:
 * a REAL `ObjectQL` engine over the SQL driver, the real plugin started on it,
 * and the boot handlers the plugin registered fired by the test, through the
 * after-boot queue the report waits in. The ledger row, the grants and the organizations are real rows; the
 * catalog is the plugin's own read over the engine registry; `messaging` and
 * `sharingRules` are the services the plugin looks up by name.
 *
 * Pins the acceptance end to end: a permission set the customer switched off,
 * renamed by the vendor with its own position binding the new name, reaches
 * the administrator under `single` (a notification) and the operator alone under
 * a wall (a log line addressed to the operator, no notification); with
 * the old name still shipped (CONTROL), nobody is told.
 *
 * [#25413] And under a wall with `OS_PLATFORM_OWNER_ORGANIZATION` naming the
 * operator's dedicated organization: one notification stamped with that
 * organization and addressed to the operator, beside the operator line, and
 * none in any other organization. The same finding set carries the same
 * `dedupKey` on the next boot, which is what the ingress deduplicates on. An
 * unknown value raises nothing in-app and says so.
 *
 * [#39641] The two upgrade reports' topics are described to the messaging
 * service's topic registry at `kernel:ready`: a real `MessagingService`
 * registry behind the `messaging` service, so its own checks judge them.
 *
 * [#39646] Each variable the access upgrade topic declares renders against
 * the payload this report really emitted.
 *
 * [#42306] Item 7: an upgrade whose incoming version of a package-shipped set
 * carries what the AI ceiling clears, while an AI service account holds the
 * set (directly or through a position), completes and is reported, naming the
 * account, the clamped items and the remedy; a set no AI account holds, or
 * one within the ceiling, reports nothing. And before the upgrade: the plan
 * service the plugin registers answers the incoming set over the ceiling,
 * held now by the AI account, from the real holder rows.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject, SysMetadataAuditObject,
} from '@objectstack/metadata-core';
import { afterBootSettled, resetPlatformAdminEmailMemo } from '@objectstack/core';
import { interpolate, MessagingService, NotificationTextRenderer } from '@objectstack/service-messaging';
import { FileI18nAdapter } from '@objectstack/service-i18n';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';

import { SecurityPlugin } from './security-plugin.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { ACCESS_UPGRADE_RECORD_SERVICE, ACCESS_UPGRADE_TOPIC } from './access-upgrade-report.js';
import { SecurityTranslations } from './translations/index.js';
import { UPGRADE_IMPACT_TOPIC } from './upgrade-impact-report.js';
import { UPGRADE_REPORT_NOTIFICATION_TOPICS } from './upgrade-report-notification-topics.js';
import { expectDeclaredVariablesRender } from './upgrade-report-topic-variables.testkit.js';

const SYS = { isSystem: true } as const;
const POSTURE_ENV = 'OS_TENANCY_POSTURE';
const OWNER_ENV = 'OS_PLATFORM_OWNER_EMAIL';
const OWNER_ORG_ENV = 'OS_PLATFORM_OWNER_ORGANIZATION';
const OPERATOR = 'operator@u1.example';
const VENDOR = 'com.acme.u1';
const DEFAULT_ORG = 'org_u1_default';
const OWNER_ORG = 'org_u1_platform';
const TENANT_ORG = 'org_u1_tenant';

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env[POSTURE_ENV];
  delete process.env[OWNER_ENV];
  delete process.env[OWNER_ORG_ENV];
  resetPlatformAdminEmailMemo();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** [#42306] A vendor set an AI service account may hold, before and after the upgrade. */
interface AiHolding {
  /** Does the incoming version carry View All on an object? */
  breach: boolean;
  holds: 'direct' | 'position' | 'none';
}
const AI_SET = 'u1_ai_reader';
const AI_POSITION = 'u1_ai_desk';
const AI_ACCOUNT = { id: 'usr_u1_bot', name: 'Field Assistant', email: 'bot@u1.example', principal_kind: 'agent' };

async function boot(
  posture: 'single' | 'isolated' | 'group',
  renamed: boolean,
  ownerOrganization?: string,
  messagingMembers: Record<string, unknown> = {},
  extra: { services?: Record<string, unknown>; apps?: unknown[] } & Partial<AiHolding> = {},
) {
  const ai: AiHolding | undefined = extra.breach === undefined ? undefined : { breach: extra.breach, holds: extra.holds ?? 'none' };
  const walled = posture !== 'single';
  if (walled) process.env[POSTURE_ENV] = posture;
  process.env[OWNER_ENV] = OPERATOR;
  if (ownerOrganization !== undefined) process.env[OWNER_ORG_ENV] = ownerOrganization;
  resetPlatformAdminEmailMemo();

  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.access-upgrade-report', name: 'Access upgrade report', version: '1.0.0',
    type: 'plugin', scope: 'system',
    objects: [
      SysOrganization, SysUser, SysMember, SysUserPermissionSet, SysUserPosition, SysMetadataActivation,
      SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject, SysMetadataAuditObject,
    ],
  } as any);
  await engine.syncSchemas();
  engines.push(engine);
  for (const app of extra.apps ?? []) engine.registerApp(app as any);

  // The vendor package after (or, in the CONTROL, before) its upgrade renamed the set.
  const setName = renamed ? 'u1_sales_representative' : 'u1_sales_rep';
  const registry = (engine as any).registry;
  registry.registerItem('permission', { name: setName, label: 'Sales', objects: {} }, 'name', VENDOR);
  registry.registerItem('position', { name: 'u1_sales_lead', label: 'Lead', permissionSets: [setName] }, 'name', VENDOR);
  if (ai) {
    // The installed version: within the ceiling, so the AI account's assignment below is admitted.
    registry.registerItem('permission', { name: AI_SET, label: 'AI reader', objects: { u1_case: { allowRead: true } } }, 'name', VENDOR);
    registry.registerItem('position', { name: AI_POSITION, label: 'AI desk', permissionSets: [AI_SET] }, 'name', VENDOR);
  }

  const metadata = { get: async () => null, list: async () => [] };
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), undefined);
  const emit = vi.fn(async () => ({ notificationId: 'n1' }));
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
    messaging: { emit, ...messagingMembers },
    sharingRules: { listDeclaredRules: async () => [] },
    ...(walled ? { 'org-scoping': { name: 'com.objectstack.org-scoping' }, tenancy: { posture } } : {}),
    ...(extra.services ?? {}),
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

  // The customer's choice: the vendor's set switched off, recorded with its package.
  await engine.insert('sys_organization', { id: DEFAULT_ORG, name: 'Default', slug: 'default' }, { context: SYS } as any);
  if (walled) {
    // The operator's dedicated organization, which the operator owns, and a tenant beside it.
    await engine.insert('sys_organization', { id: OWNER_ORG, name: 'Platform operations', slug: 'u1-platform-ops' }, { context: SYS } as any);
    await engine.insert('sys_organization', { id: TENANT_ORG, name: 'Tenant', slug: 'u1-tenant' }, { context: SYS } as any);
    await engine.insert('sys_user', {
      id: 'usr_u1_operator', name: 'Operator', email: OPERATOR, email_verified: true,
    }, { context: SYS } as any);
    await engine.insert('sys_member', {
      id: 'mem_u1_operator', organization_id: OWNER_ORG, user_id: 'usr_u1_operator', role: 'owner',
    }, { context: { isSystem: true, tenantId: OWNER_ORG } } as any);
  }
  await engine.insert('sys_metadata_activation', {
    id: 'act_u1', metadata_type: 'permission', name: 'u1_sales_rep', package_id: VENDOR, active: false,
  }, { context: SYS } as any);
  await engine.insert('sys_user_permission_set', {
    id: 'g_u1_admin', user_id: 'usr_u1_admin', permission_set: 'admin_full_access', organization_id: DEFAULT_ORG,
  }, { context: { isSystem: true, tenantId: DEFAULT_ORG } } as any);

  if (ai) {
    await engine.insert('sys_user', AI_ACCOUNT, { context: SYS } as any);
    if (ai.holds === 'direct') {
      await engine.insert('sys_user_permission_set', {
        id: 'g_u1_bot', user_id: AI_ACCOUNT.id, permission_set: AI_SET, organization_id: DEFAULT_ORG,
      }, { context: { isSystem: true, tenantId: DEFAULT_ORG } } as any);
    } else if (ai.holds === 'position') {
      await engine.insert('sys_user_position', {
        id: 'p_u1_bot', user_id: AI_ACCOUNT.id, position: AI_POSITION, organization_id: DEFAULT_ORG,
      }, { context: { isSystem: true, tenantId: DEFAULT_ORG } } as any);
    }
    // The upgrade: the incoming version of the vendor's set replaces the installed one.
    registry.registerItem('permission', {
      name: AI_SET, label: 'AI reader', objects: { u1_case: { allowRead: true, viewAllRecords: ai.breach } },
    }, 'name', VENDOR);
  }

  for (const handler of hooks.get('kernel:bootstrapped') ?? []) await handler();
  // The reports are handed to the after-boot queue, which opens here.
  for (const handler of hooks.get('kernel:listening') ?? []) await handler();
  await afterBootSettled(ctx);
  return { emit, logger, hooks, ctx };
}

describe('[ADR-0126 §6 wall 3] the access upgrade report, wired after the boot', () => {
  it('single: a switched-off set renamed by the vendor reaches the administrator, naming old, new and the binding position', async () => {
    const { emit, logger } = await boot('single', true);
    expect(emit).toHaveBeenCalledTimes(1);
    const input = (emit.mock.calls[0] as any[])[0];
    expect({ topic: input.topic, severity: input.severity, audience: input.audience, organizationId: input.organizationId })
      .toEqual({ topic: ACCESS_UPGRADE_TOPIC, severity: 'warning', audience: [OPERATOR, 'usr_u1_admin'], organizationId: DEFAULT_ORG });
    expect(input.payload.findings.reEnablements).toEqual([{
      type: 'permission', name: 'u1_sales_rep', packageId: VENDOR,
      candidates: [{ name: 'u1_sales_representative', positions: ['u1_sales_lead'] }],
    }]);
    expect(logger.error.mock.calls.some(([m]: any[]) => String(m).includes('no longer shipped under that name'))).toBe(true);
  });

  it('[#39646] every variable the topic declares renders against the payload this report sent', async () => {
    const { emit } = await boot('single', true);
    const input = (emit.mock.calls[0] as any[])[0];
    expectDeclaredVariablesRender(UPGRADE_REPORT_NOTIFICATION_TOPICS.find((d) => d.topic === ACCESS_UPGRADE_TOPIC)!, input.payload, interpolate);
    expect(input.payload.counts.reEnablements).toBe(1);
  });

  // [#40643] The notice an administrator reads lists the finding itself, in
  // their language, rendered the way the messaging service renders it at
  // delivery (`keyedText` through its own renderer, over this package's own
  // bundle), and names the Setup page holding the findings, never the server log.
  it('[#40643] the notice lists the finding with its step in each console locale, names Setup, and no server log', async () => {
    const { emit } = await boot('single', true);
    const input = (emit.mock.calls[0] as any[])[0];
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    for (const [locale, data] of Object.entries(SecurityTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
    const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as never });
    const literal = { title: input.payload.title, body: input.payload.body };
    const rendered = (locale: string) => renderer.render(input.keyedText, literal, locale);

    // The literal English is the `en` catalog rendered: one text whichever path delivered it.
    expect(rendered('en')).toEqual(literal);
    expect(literal.title).toBe('An upgrade changed what your access settings cover');
    const SETUP: Record<string, string> = {
      en: 'Setup › Notifications › Notification Events',
      'zh-CN': '系统设置 › 消息通知 › 通知事件',
      'ja-JP': 'セットアップ › 通知 › 通知イベント',
      'es-ES': 'Configuración › Notificaciones › Eventos de notificación',
    };
    for (const locale of Object.keys(SETUP)) {
      const { title, body } = rendered(locale);
      const lines = body.split('\n');
      // The intro, the one finding, the Setup line.
      expect(lines, locale).toHaveLength(3);
      expect(lines[1], locale).toContain('u1_sales_rep');
      expect(lines[1], locale).toContain('u1_sales_representative');
      expect(lines[2], locale).toContain(SETUP[locale]);
      expect(body, locale).not.toMatch(/server log|\[security\]|日志|ログ|registro del servidor/);
      if (locale !== 'en') {
        expect(title, locale).not.toBe(literal.title);
        expect(body, locale).not.toContain('Nothing was changed');
      }
    }
    const zh = rendered('zh-CN');
    expect(zh.title).toBe('升级改变了你的访问设置所覆盖的范围');
    expect(zh.body.split('\n')[1]).toBe('• 权限集「u1_sales_rep」：你已停用它，而软件包 com.acme.u1 不再提供这个名称，改为提供 '
      + 'u1_sales_representative，这些都没有停用记录；其中之一可能就是同一项，以新名称重新生效了。请逐一查看，并停用改名后的那一项。');
    expect(zh.body.split('\n')[2]).toBe('完整的发现见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。');
    // The data a template or the Setup page reads is unchanged.
    expect(input.payload.counts).toEqual({
      reEnablements: 1, orphans: 1, collisions: 0, brokenReferences: 0, uncoveredDenies: 0, agentCeilingClamps: 0,
    });
  });

  for (const posture of ['isolated', 'group'] as const) {
    it(`${posture}: the same finding is raised to the operator alone, in the log — no emit, no organization told`, async () => {
      const { emit, logger } = await boot(posture, true);
      expect(emit).not.toHaveBeenCalled();
      const lines = logger.error.mock.calls.map(([m, , meta]: any[]) => ({ m: String(m), meta }));
      expect(lines.some((l: any) => l.m.includes('no longer shipped under that name'))).toBe(true);
      const operator = lines.find((l: any) => l.m.startsWith('[security] platform operator:'));
      expect(operator?.meta?.operators).toEqual([OPERATOR]);
      expect(lines.some((l: any) => l.m.includes('reached no administrator'))).toBe(false);
    });
  }

  for (const posture of ['isolated', 'group'] as const) {
    it(`${posture} with OS_PLATFORM_OWNER_ORGANIZATION: one notification in the operator's organization, to the operator, beside the operator line`, async () => {
      const first = await boot(posture, true, 'u1-platform-ops');
      expect(first.emit).toHaveBeenCalledTimes(1);
      const input = (first.emit.mock.calls[0] as any[])[0];
      expect({ topic: input.topic, severity: input.severity, audience: input.audience, organizationId: input.organizationId })
        .toEqual({ topic: ACCESS_UPGRADE_TOPIC, severity: 'warning', audience: [OPERATOR], organizationId: OWNER_ORG });
      expect(input.payload.findings.reEnablements[0].name).toBe('u1_sales_rep');
      const lines = first.logger.error.mock.calls.map(([m, , meta]: any[]) => ({ m: String(m), meta }));
      const operator = lines.find((l: any) => l.m.startsWith('[security] platform operator:'));
      expect(operator?.m).toContain('A copy is raised in-app in the organization OS_PLATFORM_OWNER_ORGANIZATION names');
      expect(operator?.meta).toMatchObject({ operators: [OPERATOR], organizationId: OWNER_ORG });
      // The dedicated organization holds the operator only: no visibility warning.
      expect(first.logger.warn.mock.calls.some(([m]: any[]) => String(m).includes('OS_PLATFORM_OWNER_ORGANIZATION names'))).toBe(false);

      // The next boot, same finding set: the same dedupKey, the ingress's idempotency key.
      const second = await boot(posture, true, 'u1-platform-ops');
      expect((second.emit.mock.calls[0] as any[])[0].dedupKey).toBe(input.dedupKey);
    });
  }

  it('isolated with an unknown OS_PLATFORM_OWNER_ORGANIZATION: nothing is raised in-app, and the error names the value', async () => {
    const { emit, logger } = await boot('isolated', true, 'u1-platform-opz');
    expect(emit).not.toHaveBeenCalled();
    const lines = logger.error.mock.calls.map(([m]: any[]) => String(m));
    expect(lines.some((m: string) => m.includes('"u1-platform-opz" names no organization by id or by slug'))).toBe(true);
    expect(lines.find((m: string) => m.startsWith('[security] platform operator:'))).toContain('no organization is told');
  });

  for (const posture of ['single', 'isolated'] as const) {
    it(`${posture} CONTROL: the switched-off name still ships — nobody is told`, async () => {
      const { emit, logger } = await boot(posture, false);
      expect(emit).not.toHaveBeenCalled();
      expect(logger.info.mock.calls.some(([m]: any[]) => String(m).includes('access upgrade report: every activation ledger row'))).toBe(true);
    });
  }
});

/**
 * [ADR-0168 D2, ruling 7877990623 (S32)] The plugin hands the boot report the
 * marketplace door's install record, looked up by the name the door registers
 * it under, so a set an upgrade added to an adjusted position is replayed in
 * the delivery; without the door, the boot log says the plan alone lists it.
 */
describe('[ADR-0168 D2] S32: the access upgrade report reads the door\'s install record, wired after the boot', () => {
  const APP = 'com.acme.u1s32';
  const apps = [
    {
      id: APP, name: APP, version: '2.0.0', type: 'app', namespace: 'u1s32',
      objects: [{ name: 'u1s32_deal', fields: { name: { type: 'text' } } }],
      permissions: [{ name: 'u1s32_base', objects: { u1s32_deal: { allowRead: true } } }, { name: 'u1s32_quote', objects: { u1s32_deal: { allowRead: true } } }],
      positions: [{ name: 'u1s32_lead', label: 'Lead', permissionSets: ['u1s32_base', 'u1s32_quote'] }],
    },
    {
      id: `${APP}.custom`, name: `${APP}.custom`, version: '1.0.0', type: 'app', namespace: 'u1s32_custom', dependencies: { [APP]: '^2.0.0' },
      positionExtensions: [{ extend: 'u1s32_lead', removeSets: ['u1s32_base'] }],
    },
  ];

  it('a recorded set is replayed into the one notification, as an information line', async () => {
    const vendorAddedSets = vi.fn((id: string) => (id === APP ? [{ position: 'u1s32_lead', set: 'u1s32_quote' }] : undefined));
    const { emit } = await boot('single', false, undefined, {}, { services: { [ACCESS_UPGRADE_RECORD_SERVICE]: { vendorAddedSets } }, apps });
    expect(vendorAddedSets).toHaveBeenCalledWith(APP);
    expect(emit).toHaveBeenCalledTimes(1);
    const input = (emit.mock.calls[0] as any[])[0];
    expect(input.payload.findings.adjustments.map((f: any) => [f.class, f.name, f.cell ?? f.set])).toEqual([
      ['in_force_narrower_than_app', 'u1s32_lead', 'removeSets.u1s32_base'],
      ['vendor_added_set', 'u1s32_lead', 'u1s32_quote'],
    ]);
    expect(input.keyedText.params.findings.list.at(-1).key).toBe('messages.securityAccessUpgradeItemAdjustmentVendorAddedSet');
  });

  it('[#44012] a cell the record says the upgrade left as it was is not told; with nothing else to tell, no notification is sent', async () => {
    const stamped = structuredClone(apps) as any[];
    stamped[1].positionExtensions[0].basedOn = '1.0.0';
    const cell = { type: 'position_extension', name: 'u1s32_lead', cell: 'removeSets.u1s32_base', basedOn: '1.0.0' };
    const unchangedAdjustments = vi.fn((id: string) => (id === APP ? [cell] : undefined));
    const record = { vendorAddedSets: () => [], unchangedAdjustments };
    const settled = await boot('single', false, undefined, {}, { services: { [ACCESS_UPGRADE_RECORD_SERVICE]: record }, apps: stamped });
    expect(unchangedAdjustments).toHaveBeenCalledWith(APP);
    expect(settled.emit).not.toHaveBeenCalled();
    expect(settled.logger.info.mock.calls.some(([m]: any[]) => String(m).includes('1 access adjustment cell(s) need no action'))).toBe(true);
    // CONTROL: the same rows with no such record are told.
    const owed = await boot('single', false, undefined, {}, { services: { [ACCESS_UPGRADE_RECORD_SERVICE]: { vendorAddedSets: () => [] } }, apps: stamped });
    expect((owed.emit.mock.calls[0] as any[])[0].payload.findings.adjustments).toHaveLength(1);
  });

  it('CONTROL: without the door, no line is replayed and the boot log says the plan alone lists it', async () => {
    const { emit, logger } = await boot('single', false, undefined, {}, { apps });
    const input = (emit.mock.calls[0] as any[])[0];
    expect(input.payload.findings.adjustments.map((f: any) => f.class)).toEqual(['in_force_narrower_than_app']);
    expect(logger.info.mock.calls.filter(([m]: any[]) => String(m).includes(`${APP} is loaded from code`))).toHaveLength(1);
  });
});

describe('[#42306] an upgrade that brings a set an AI account holds over the AI ceiling', () => {
  for (const holds of ['direct', 'position'] as const) {
    it(`completes, and the boot report, the notice and its Setup event name the account, the items and the remedy (${holds})`, async () => {
      const { emit, logger } = await boot('single', false, undefined, {}, { breach: true, holds });
      expect(emit).toHaveBeenCalledTimes(1);
      const input = (emit.mock.calls[0] as any[])[0];
      expect(input.topic).toBe(ACCESS_UPGRADE_TOPIC);
      // The finding class, as the Setup event's payload carries it.
      expect(input.payload.findings.agentCeilingClamps).toEqual([{
        set: AI_SET,
        packageId: VENDOR,
        items: ['objects.u1_case.viewAllRecords'],
        accounts: [{
          id: AI_ACCOUNT.id, displayName: AI_ACCOUNT.name,
          direct: holds === 'direct', positions: holds === 'position' ? [AI_POSITION] : [],
        }],
        remedy: { readScope: 'org' },
      }]);
      expect(input.payload.counts.agentCeilingClamps).toBe(1);
      // The administrator's notice: the account, the item and the remedy, asking for action.
      expect(input.keyedText.bodyKey).toBe('messages.securityAccessUpgradeNoticeBody');
      const item = input.payload.body.split('\n')[1];
      expect(item).toContain(`Permission set '${AI_SET}' of package ${VENDOR}`);
      expect(item).toContain(`${AI_ACCOUNT.name} (${AI_ACCOUNT.id})`);
      expect(item).toContain('objects.u1_case.viewAllRecords');
      expect(item).toContain('read scope to Entire organization');
      // The boot log carries the class once, at error, with the remedy.
      const line = logger.error.mock.calls.find(([m]: any[]) => String(m).includes('package-shipped permission set(s) carry'));
      expect(String(line?.[0])).toContain("readScope to 'org'");
      expect((line?.[2] as any)?.count).toBe(1);
      expectDeclaredVariablesRender(UPGRADE_REPORT_NOTIFICATION_TOPICS.find((d) => d.topic === ACCESS_UPGRADE_TOPIC)!, input.payload, interpolate);
    });
  }

  it('the notice renders the finding in each console locale', async () => {
    const { emit } = await boot('single', false, undefined, {}, { breach: true, holds: 'direct' });
    const input = (emit.mock.calls[0] as any[])[0];
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    for (const [locale, data] of Object.entries(SecurityTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
    const renderer = new NotificationTextRenderer({ getData: () => undefined, getI18n: () => i18n as never });
    const literal = { title: input.payload.title, body: input.payload.body };
    expect(renderer.render(input.keyedText, literal, 'en')).toEqual(literal);
    for (const locale of ['zh-CN', 'ja-JP', 'es-ES']) {
      const item = renderer.render(input.keyedText, literal, locale).body.split('\n')[1];
      expect(item, locale).toContain(AI_SET);
      expect(item, locale).toContain(AI_ACCOUNT.id);
      expect(item, locale).not.toContain('AI service accounts hold it');
    }
  });

  it('CONTROL: the same upgrade with no AI account holding the set reports nothing', async () => {
    const { emit, logger } = await boot('single', false, undefined, {}, { breach: true, holds: 'none' });
    expect(emit).not.toHaveBeenCalled();
    expect(logger.error.mock.calls.some(([m]: any[]) => String(m).includes('package-shipped permission set(s) carry'))).toBe(false);
  });

  it('CONTROL: an upgrade that keeps the held set within the ceiling reports nothing', async () => {
    const { emit, logger } = await boot('single', false, undefined, {}, { breach: false, holds: 'direct' });
    expect(emit).not.toHaveBeenCalled();
    expect(logger.error.mock.calls.some(([m]: any[]) => String(m).includes('package-shipped permission set(s) carry'))).toBe(false);
  });
});

// [#42306] The fourth channel: the upgrade plan BEFORE the upgrade asks the
// service the plugin registers, over the real engine and the real holder rows.
describe('[#42306] the upgrade plan service the plugin registers', () => {
  const planService = (ctx: any) => {
    const call = ctx.registerService.mock.calls.find(([name]: any[]) => name === 'security.agentCeilingPlan');
    return call?.[1] as { planAgentCeiling(incoming: unknown): Promise<unknown[]> } | undefined;
  };
  const incoming = (viewAllRecords: boolean) => ({
    id: VENDOR, version: '2.0.0',
    permissions: [{ name: AI_SET, label: 'AI reader', objects: { u1_case: { allowRead: true, viewAllRecords } } }],
  });

  for (const holds of ['direct', 'position'] as const) {
    it(`answers an incoming set above the ceiling that the AI account holds now (${holds}), and refuses nothing`, async () => {
      // The installed set stays within the ceiling: the environment as it stands before the upgrade.
      const { ctx, emit } = await boot('single', false, undefined, {}, { breach: false, holds });
      expect(emit).not.toHaveBeenCalled();
      const service = planService(ctx);
      expect(typeof service?.planAgentCeiling).toBe('function');
      expect(await service!.planAgentCeiling(incoming(true))).toEqual([{
        set: AI_SET,
        packageId: VENDOR,
        items: ['objects.u1_case.viewAllRecords'],
        accounts: [{
          id: AI_ACCOUNT.id, displayName: AI_ACCOUNT.name,
          direct: holds === 'direct', positions: holds === 'position' ? [AI_POSITION] : [],
        }],
        remedy: { readScope: 'org' },
      }]);
    });
  }

  it('CONTROL: an incoming set within the ceiling, or one no AI account holds, answers nothing', async () => {
    const held = await boot('single', false, undefined, {}, { breach: false, holds: 'direct' });
    expect(await planService(held.ctx)!.planAgentCeiling(incoming(false))).toEqual([]);
    const unheld = await boot('single', false, undefined, {}, { breach: false, holds: 'none' });
    expect(await planService(unheld.ctx)!.planAgentCeiling(incoming(true))).toEqual([]);
  });
});

describe('the upgrade reports describe their topics to the messaging service at kernel:ready', () => {
  const silent = { debug() {}, info() {}, warn() {}, error() {} } as any;

  it('registers security.access_upgrade and system.upgrade_impact with a label and a description', async () => {
    const registry = new MessagingService({ logger: silent });
    const { hooks, logger } = await boot('single', false, undefined, {
      registerNotificationTopics: (d: never) => registry.registerNotificationTopics(d),
    });
    expect(registry.notificationTopics.ids()).toEqual([]);
    for (const handler of hooks.get('kernel:ready') ?? []) await handler();
    expect(registry.notificationTopics.ids()).toEqual([ACCESS_UPGRADE_TOPIC, UPGRADE_IMPACT_TOPIC]);
    const rendered = registry.notificationTopics.render(undefined, undefined);
    for (const d of UPGRADE_REPORT_NOTIFICATION_TOPICS) {
      expect(rendered.find((t) => t.topic === d.topic)).toEqual({
        topic: d.topic, label: d.label.fallback, description: d.description.fallback,
        variables: d.variables.map((v) => ({ name: v.name, description: v.description.fallback })),
      });
    }
    expect(logger.warn.mock.calls.some(([m]: any[]) => String(m).includes('notification topics were NOT described'))).toBe(false);
  });

  it('a refused registration is one warn, and the boot goes on', async () => {
    const registry = new MessagingService({ logger: silent });
    registry.registerNotificationTopics([UPGRADE_REPORT_NOTIFICATION_TOPICS[1]!]);
    const { hooks, logger } = await boot('single', false, undefined, {
      registerNotificationTopics: (d: never) => registry.registerNotificationTopics(d),
    });
    for (const handler of hooks.get('kernel:ready') ?? []) await handler();
    expect(registry.notificationTopics.ids()).toEqual([UPGRADE_IMPACT_TOPIC]);
    expect(logger.warn.mock.calls.filter(([m]: any[]) => String(m).includes('notification topics were NOT described'))).toHaveLength(1);
  });
});
