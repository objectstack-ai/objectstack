// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §6 wall 3] The access upgrade check as `SecurityPlugin` registers
 * it (`security.accessUpgradeCheck`): a REAL `ObjectQL` engine over the SQL
 * driver holding version 1 of a vendor package, the real plugin started on
 * it, and the service the plugin registered asked about version 2.
 *
 * Pins what the marketplace door refuses on: the findings the upgrade would
 * CREATE — for each of the four access types, with a CONTROL that keeps the
 * name — and nothing that predates it. Also the two clone-body cases the card
 * names (a field the new version removed, a field deny the managed set
 * gained), read through the registry's own record of version 1, and the
 * fail-closed answers.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject, SysMetadataAuditObject,
} from '@objectstack/metadata-core';
import { SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';

import { SecurityPlugin } from './security-plugin.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import type { AccessAdjustmentFinding } from '@objectstack/core';
import {
  ACCESS_UPGRADE_CHECK_SERVICE,
  accessAdjustmentsToAcknowledge,
  accessUpgradeDelta,
  type AccessUpgradeCheck,
  type AccessUpgradeCheckResult,
} from './access-upgrade-check.js';
import { accessUpgradeDedupKey, type AccessUpgradeReport } from './access-upgrade-report.js';

const SYS = { isSystem: true } as const;
const VENDOR = 'com.acme.u2';

interface Names { set: string; position: string; rule: string; capability: string | null }
const V1: Names = { set: 'u2_sales_rep', position: 'u2_lead', rule: 'u2_share_open', capability: 'u2.export' };

function vendorBody(
  version: string,
  names: Names,
  extra: { fields?: Record<string, unknown>; setFields?: Record<string, unknown>; viewAll?: boolean } = {},
) {
  return {
    id: VENDOR, name: 'U2 vendor', version, type: 'app',
    objects: [{ name: 'u2_deal', label: 'Deal', fields: extra.fields ?? { amount: { type: 'number' }, stage: { type: 'text' } } }],
    capabilities: names.capability ? [{ name: names.capability, label: 'Export' }] : [],
    permissions: [{
      name: names.set, label: 'Sales rep',
      objects: { u2_deal: { allowRead: true, allowEdit: true, ...(extra.viewAll ? { viewAllRecords: true } : {}) } },
      ...(extra.setFields ? { fields: extra.setFields } : {}),
      ...(names.capability ? { systemPermissions: [names.capability] } : {}),
    }],
    positions: [{ name: names.position, label: 'Lead', permissionSets: [names.set] }],
    sharingRules: [{ name: names.rule, object: 'u2_deal' }],
  };
}

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

interface Seed {
  ledger?: Array<{ type: string; name: string; packageId?: string; active: boolean }>;
  customerSets?: Array<Record<string, unknown>>;
  failLedger?: boolean;
  /** [ADR-0168 D3] The vendor's paired `.custom` package, registered beside version 1. */
  pair?: Record<string, unknown>;
  /** Version 1 as registered, when not the default body. */
  installed?: ReturnType<typeof vendorBody>;
  /** [#42306] An AI service account holding the vendor's set directly, assigned before this boot. */
  aiHolder?: boolean;
}

async function boot(seed: Seed = {}, start = true) {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.access-upgrade-check', name: 'Access upgrade check', version: '1.0.0',
    type: 'plugin', scope: 'system',
    objects: [
      SysOrganization, SysUser, SysUserPermissionSet, SysMetadataActivation,
      SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject, SysMetadataAuditObject,
    ],
  } as any);
  // Version 1 of the vendor package, as the boot registered it.
  const installed = seed.installed ?? vendorBody('1.0.0', V1, { setFields: { 'u2_deal.amount': { readable: true, editable: true } } });
  engine.registerApp(installed as any);
  if (seed.pair) engine.registerApp(seed.pair as any);
  await engine.syncSchemas();
  engines.push(engine);
  const registry = (engine as any).registry;
  for (const set of installed.permissions) registry.registerItem('permission', set, 'name', VENDOR);
  for (const position of installed.positions) registry.registerItem('position', position, 'name', VENDOR);
  for (const capability of installed.capabilities) registry.registerItem('capability', capability, 'name', VENDOR);

  const customerSets = seed.customerSets ?? [];
  const metadata = {
    get: async (type: string, name: string) => (type === 'permission' ? customerSets.find((s) => s.name === name) ?? null : null),
    list: async (type: string) => (type === 'permission' ? customerSets : []),
  };
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata,
    protocol: new ObjectStackProtocolImplementation(engine as never, () => new Map(), undefined),
    sharingRules: { listDeclaredRules: async () => installed.sharingRules.map((r) => ({ ...r, packageId: VENDOR })) },
  };
  const registered = new Map<string, unknown>();
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: () => undefined,
    registerService: (name: string, service: unknown) => registered.set(name, service),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  if (seed.aiHolder) {
    await engine.insert('sys_user', { id: 'usr_u2_bot', name: 'Bot', email: 'bot@u2.example', principal_kind: 'agent' }, { context: SYS } as any);
    await engine.insert('sys_user_permission_set', {
      id: 'g_u2_bot', user_id: 'usr_u2_bot', permission_set: V1.set, organization_id: 'org_u2',
    }, { context: SYS } as any);
  }
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx);
  if (start) await plugin.start(ctx);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);

  let n = 0;
  for (const row of seed.ledger ?? []) {
    await engine.insert('sys_metadata_activation', {
      id: `act_${n++}`, metadata_type: row.type, name: row.name, package_id: row.packageId ?? VENDOR, active: row.active,
    }, { context: SYS } as any);
  }
  if (seed.failLedger) {
    const find = engine.find.bind(engine);
    vi.spyOn(engine, 'find').mockImplementation(async (object: string, options: any) => {
      if (object === 'sys_metadata_activation') throw new Error('ledger store offline');
      return find(object, options);
    });
  }
  return registered.get(ACCESS_UPGRADE_CHECK_SERVICE) as AccessUpgradeCheck;
}

const ask = (check: AccessUpgradeCheck, names: Names, extra?: Parameters<typeof vendorBody>[2]) =>
  check.check({ packageId: VENDOR, manifest: vendorBody('2.0.0', names, extra) });

function findings(result: AccessUpgradeCheckResult): AccessUpgradeReport {
  if (result.outcome !== 'findings') throw new Error(`expected findings, got ${JSON.stringify(result)}`);
  return result.findings;
}

describe('[ADR-0126 §6 wall 3] security.accessUpgradeCheck, as SecurityPlugin registers it', () => {
  it('permission set: a switched-off set the upgrade renames is a suspected re-enablement, naming the binding position', async () => {
    const check = await boot({ ledger: [{ type: 'permission', name: V1.set, active: false }] });
    const report = findings(await ask(check, { ...V1, set: 'u2_sales_representative' }));
    expect(report.reEnablements).toEqual([{
      type: 'permission', name: V1.set, packageId: VENDOR,
      candidates: [{ name: 'u2_sales_representative', positions: [V1.position] }],
    }]);
  });

  it('position: a switched-off position the upgrade renames is a suspected re-enablement', async () => {
    const check = await boot({ ledger: [{ type: 'position', name: V1.position, active: false }] });
    const report = findings(await ask(check, { ...V1, position: 'u2_team_lead' }));
    expect(report.reEnablements).toEqual([{
      type: 'position', name: V1.position, packageId: VENDOR, candidates: [{ name: 'u2_team_lead', positions: [] }],
    }]);
  });

  it('sharing rule: a switched-off declared rule the upgrade renames is a suspected re-enablement', async () => {
    const check = await boot({ ledger: [{ type: 'sharing_rule', name: V1.rule, active: false }] });
    const report = findings(await ask(check, { ...V1, rule: 'u2_share_open_deals' }));
    expect(report.reEnablements).toEqual([{
      type: 'sharing_rule', name: V1.rule, packageId: VENDOR, candidates: [{ name: 'u2_share_open_deals', positions: [] }],
    }]);
  });

  it('capability: a customer set naming a capability the upgrade drops is a broken reference', async () => {
    const check = await boot({
      customerSets: [{ name: 'cust_exporter', label: 'Exporter', _provenance: 'org', objects: {}, systemPermissions: [V1.capability] }],
    });
    const report = findings(await ask(check, { ...V1, capability: null }));
    expect(report.brokenReferences).toEqual([
      { type: 'permission', name: 'cust_exporter', missing: [{ kind: 'capability', name: V1.capability }] },
    ]);
  });

  for (const type of ['permission', 'position', 'sharing_rule'] as const) {
    it(`${type} CONTROL: the upgrade that keeps the switched-off name is clean`, async () => {
      const name = type === 'permission' ? V1.set : type === 'position' ? V1.position : V1.rule;
      const check = await boot({ ledger: [{ type, name, active: false }] });
      expect(await ask(check, V1)).toEqual({ outcome: 'clean', adjustments: [] });
    });
  }

  // [#42306] The maintainer's ruling 7880044818, option B: an upgrade bringing a
  // set an AI account holds over the AI ceiling is neither refused nor held for
  // confirmation, so this check — what the door refuses on — never carries it.
  it('[#42306] an upgrade that brings a set an AI account holds over the AI ceiling is clean here: the boot report carries it', async () => {
    const check = await boot({ aiHolder: true });
    const result = await ask(check, V1, { viewAll: true });
    expect(result).toEqual({ outcome: 'clean', adjustments: [] });
  });

  it('capability CONTROL: the upgrade that keeps the capability is clean', async () => {
    const check = await boot({
      customerSets: [{ name: 'cust_exporter', label: 'Exporter', _provenance: 'org', objects: {}, systemPermissions: [V1.capability] }],
    });
    expect(await ask(check, V1)).toEqual({ outcome: 'clean', adjustments: [] });
  });

  it('a customer set naming a field the upgrade removes is a broken reference — version 1 read from the registry', async () => {
    const check = await boot({
      customerSets: [{
        name: 'cust_deal_reader', label: 'Deal reader', _provenance: 'org',
        objects: { u2_deal: { allowRead: true } }, fields: { 'u2_deal.stage': { readable: true } },
      }],
    });
    const report = findings(await ask(check, V1, { fields: { amount: { type: 'number' } } }));
    expect(report.brokenReferences).toEqual([
      { type: 'permission', name: 'cust_deal_reader', missing: [{ kind: 'field', name: 'u2_deal.stage' }] },
    ]);
  });

  it('a field deny the managed set gains, which a customer set granting the object lacks, is reported', async () => {
    const check = await boot({
      customerSets: [{ name: 'cust_deal_reader', label: 'Deal reader', _provenance: 'org', objects: { u2_deal: { allowRead: true } } }],
    });
    const report = findings(await ask(check, V1, { setFields: { 'u2_deal.amount': { readable: false } } }));
    expect(report.uncoveredDenies).toEqual([{
      managedSet: V1.set, packageId: VENDOR, customerSet: 'cust_deal_reader', object: 'u2_deal',
      fields: [{ field: 'u2_deal.amount', denies: 'read' }],
    }]);
  });

  it('an edit deny is reported against a customer set whose edit grant reads, and not against a stored one without read, which edits nothing', async () => {
    const check = await boot({
      customerSets: [
        { name: 'cust_deal_editor', label: 'Deal editor', _provenance: 'org', objects: { u2_deal: { allowRead: true, allowEdit: true } } },
        // An object permission that edits a record also reads it: a stored set
        // granting edit without read grants no edit, so no edit deny is missing.
        { name: 'cust_deal_blind_editor', label: 'Deal editor, no read', _provenance: 'org', objects: { u2_deal: { allowEdit: true } } },
      ],
    });
    const report = findings(await ask(check, V1, { setFields: { 'u2_deal.amount': { readable: true, editable: false } } }));
    expect(report.uncoveredDenies).toEqual([{
      managedSet: V1.set, packageId: VENDOR, customerSet: 'cust_deal_editor', object: 'u2_deal',
      fields: [{ field: 'u2_deal.amount', denies: 'edit' }],
    }]);
  });

  it('a finding that predates the upgrade is not the upgrade\'s: the answer is clean', async () => {
    const check = await boot({ ledger: [{ type: 'permission', name: 'gone_set', packageId: 'com.other.pkg', active: false }] });
    expect(await ask(check, V1)).toEqual({ outcome: 'clean', adjustments: [] });
  });

  it('a ledger that cannot be read stops the check — never "no finding"', async () => {
    const check = await boot({ ledger: [{ type: 'permission', name: V1.set, active: false }], failLedger: true });
    expect(await ask(check, V1)).toMatchObject({ outcome: 'stopped', stop: 'scan-unreadable', reading: 'sys_metadata_activation' });
  });

  it('before the plugin starts the check is unbound, and says so', async () => {
    const check = await boot({}, false);
    expect(await ask(check, V1)).toMatchObject({ outcome: 'stopped', stop: 'unbound' });
  });
});

/**
 * [ADR-0168 D2, D4] The check lists the customer's access adjustments the
 * upgrade meets — every standing one, judged against the incoming version with
 * the installed one as the previous. [ruling 7882563871] Only the fail-open
 * ones the upgrade changes against the installed version join the delta and
 * its token; every other one is listed only.
 */
describe('[ADR-0168 D2] the check lists the access adjustments the upgrade meets', () => {
  const PAIR_ID = `${VENDOR}.custom`;
  const shared = (body: ReturnType<typeof vendorBody>, sharingModel: string) => ({
    ...body, objects: body.objects.map((o) => ({ ...o, sharingModel })),
  });
  const v1 = shared(vendorBody('1.0.0', V1), 'public_read_write');
  const v2 = {
    ...shared(vendorBody('2.0.0', V1), 'private'),
    permissions: [...vendorBody('2.0.0', V1).permissions, { name: 'u2_quote_user', label: 'Quote user', objects: { u2_deal: { allowRead: true } } }],
    positions: [{ name: V1.position, label: 'Lead', permissionSets: [V1.set, 'u2_quote_user'] }],
  };
  const pair = {
    id: PAIR_ID, name: PAIR_ID, version: '0.1.0', type: 'app', namespace: 'u2_custom', dependencies: { [VENDOR]: '^1' },
    objectExtensions: [{ extend: 'u2_deal', sharingModel: 'public_read' }],
    positionExtensions: [{ extend: V1.position, removeSets: [V1.set] }],
    permissionExtensions: [{ extend: V1.set, package: VENDOR, objects: { u2_deal: { allowEdit: false } } }],
  };
  const shape = (f: { class: string; type: string; name: string; cell?: string; set?: string }) => [f.class, f.type, f.name, f.cell ?? f.set];

  it('every standing adjustment is listed, the fail-open ones first, each with its sentence; the changed wider one alone is asked', async () => {
    const check = await boot({ installed: v1, pair });
    const result = await check.check({ packageId: VENDOR, manifest: v2 });
    // Version 1's public_read_write made the customer's public_read narrower; version 2's private makes it wider.
    expect(result.outcome).toBe('findings');
    if (result.outcome !== 'findings') return;
    expect(result.adjustments?.map(shape)).toEqual([
      ['in_force_wider_than_app', 'object_extension', 'u2_deal', 'sharingModel'],
      ['in_force_narrower_than_app', 'permission_extension', V1.set, 'objects.u2_deal.allowEdit'],
      ['in_force_narrower_than_app', 'position_extension', V1.position, `removeSets.${V1.set}`],
      ['vendor_added_set', 'position_extension', V1.position, 'u2_quote_user'],
    ]);
    const [wider, , , added] = result.adjustments!;
    expect(wider).toMatchObject({ value: 'public_read', appValue: 'private', appValueBefore: 'public_read_write', requiresAcknowledgement: true });
    expect(wider.describe).toBe(
      "Object 'u2_deal', sharingModel: the app's value is 'private'; your setting 'public_read' is still in force and is wider "
        + "than the app's. Review it in Setup: adopt the app's value, or keep yours.",
    );
    expect(added.describe).toContain('adds the permission set u2_quote_user');
    expect(added.requiresAcknowledgement).toBe(false);
    expect(result.adjustments!.map((f) => f.acknowledgement?.required)).toEqual([true, undefined, undefined, undefined]);
    expect(wider.acknowledgement).toEqual({
      required: true,
      key: 'messages.securityAccessUpgradeAdjustmentAcknowledgeRequired',
      describe: 'This upgrade changes it compared with the installed version, so the upgrade needs your acknowledgement of it.',
    });
    const { adjustments, ...rest } = result.findings;
    expect(adjustments).toEqual([wider]);
    expect(rest).toEqual({ orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], agentCeilingClamps: [], absent: expect.any(Array) });
    expect(result.findingSet).toBe(accessUpgradeDedupKey(result.findings));
  });

  it('[#42711] a zh-CN reader gets each finding and adjustment in Chinese, under the token an English reader gets', async () => {
    const check = await boot({
      installed: v1, pair, ledger: [{ type: 'capability', name: 'x', active: true }, { type: 'permission', name: V1.set, active: false }],
    });
    const renamed = { ...v2, permissions: v2.permissions.map((p) => (p.name === V1.set ? { ...p, name: 'u2_seller' } : p)) };
    const ask2 = (locale?: string) => check.check({ packageId: VENDOR, manifest: renamed, ...(locale ? { locale } : {}) });
    const [en, zh, enUS, unknown] = [await ask2(), await ask2('zh-CN'), await ask2('en-US'), await ask2('sw')];
    if (en.outcome !== 'findings' || zh.outcome !== 'findings') throw new Error('expected findings');
    expect(zh.findingSet).toBe(en.findingSet);
    expect(en.findingSet).toBe(accessUpgradeDedupKey(en.findings));
    // English, and a language with no pack, are the answer with no locale, byte for byte.
    expect(enUS).toEqual(en);
    expect(unknown).toEqual(en);
    expect(en.findings.reEnablements[0]).not.toHaveProperty('describe');

    expect(zh.findings.reEnablements[0].describe).toMatch(new RegExp(`^权限集「${V1.set}」：你已停用它，而软件包 ${VENDOR} 不再提供这个名称`));
    const wider = zh.adjustments!.find((f) => f.class === 'in_force_wider_than_app')!;
    expect(wider.describe).toBe('对象「Deal」，默认可见范围：应用的值是「仅负责人」；你的设置「所有人可查看」仍在生效，比应用的值更宽。请在系统设置中查看：采用应用的值，或保持你的设置。');
    expect(wider.acknowledgement).toEqual({
      required: true, key: 'messages.securityAccessUpgradeAdjustmentAcknowledgeRequired',
      describe: '与已安装的版本相比，本次升级改变了它，因此升级需要你的确认。',
    });
    expect(zh.findings.adjustments).toContainEqual(wider);
    // Only the words differ: every other member of the listing is the English answer's.
    const bare = (list: typeof zh.adjustments) => list!.map(({ describe: _d, acknowledgement, ...f }) => ({ ...f, required: acknowledgement?.required }));
    expect(bare(zh.adjustments)).toEqual(bare(en.adjustments));
    for (const f of zh.adjustments!) expect(f.describe).toMatch(/[\u4e00-\u9fff]/);
  });

  it('an unchanged fail-open adjustment is listed and never asked: the answer is clean', async () => {
    // Version 1 already shared the deal private: the customer's public_read was wider then too.
    const check = await boot({ installed: shared(vendorBody('1.0.0', V1), 'private'), pair });
    const result = await check.check({ packageId: VENDOR, manifest: v2 });
    expect(result.outcome).toBe('clean');
    if (result.outcome !== 'clean') return;
    expect(result.adjustments?.[0]).toMatchObject({ class: 'in_force_wider_than_app', acknowledgement: { required: false } });
    expect(result.adjustments?.[0]).not.toHaveProperty('appValueBefore');
  });

  it('beside a finding the upgrade creates, unchanged adjustments leave its token as it is; a changed one joins it', async () => {
    const ledger = [{ type: 'permission', name: V1.set, active: false }];
    const v1Private = shared(vendorBody('1.0.0', V1), 'private');
    // The sharing-model row alone: the rename below takes the set the other two rows adjust away, a change of its own.
    const sharingOnly = { ...pair, positionExtensions: [], permissionExtensions: [] };
    const unchanged = await boot({ installed: v1Private, pair: sharingOnly, ledger });
    const changed = await boot({ installed: v1, pair: sharingOnly, ledger });
    const without = await boot({ installed: v1Private, ledger });
    const renamed = { ...v2, permissions: v2.permissions.map((p) => (p.name === V1.set ? { ...p, name: 'u2_sales_representative' } : p)) };
    const a = await unchanged.check({ packageId: VENDOR, manifest: renamed });
    const b = await without.check({ packageId: VENDOR, manifest: renamed });
    const c = await changed.check({ packageId: VENDOR, manifest: renamed });
    if (a.outcome !== 'findings' || b.outcome !== 'findings' || c.outcome !== 'findings') throw new Error('expected findings');
    expect(a.findingSet).toBe(b.findingSet);
    expect(a.findings.adjustments).toEqual([]);
    expect(a.adjustments?.length).toBeGreaterThan(0);
    expect(b.adjustments).toEqual([]);
    expect(c.findings.reEnablements).toEqual(a.findings.reEnablements);
    expect(c.findings.adjustments.map(shape)).toEqual([['in_force_wider_than_app', 'object_extension', 'u2_deal', 'sharingModel']]);
    expect(c.findingSet).not.toBe(a.findingSet);
  });

  it('[#47920] a permission cell on an object the pair itself created is not listed and never asked; a real adjustment beside it still is', async () => {
    const OLD = 'u2_old_user';
    const withOld = (version: string) => {
      const body = vendorBody(version, V1);
      return { ...body, permissions: [...body.permissions, { name: OLD, label: 'Old user', objects: { u2_deal: { allowRead: true, allowEdit: true } } }] };
    };
    // The app drops the set the customer adjusted.
    const upgrade = async (objects: Record<string, unknown>) => {
      const check = await boot({
        installed: withOld('1.0.0'),
        pair: {
          id: PAIR_ID, name: PAIR_ID, version: '0.1.0', type: 'app', namespace: 'u2_custom', dependencies: { [VENDOR]: '^1' },
          objects: [{ name: 'u2_custom_visit', label: 'Visit', fields: { note: { type: 'text' } } }],
          permissionExtensions: [
            { extend: OLD, package: VENDOR, objects: { u2_custom_visit: { allowRead: true }, ...objects }, fields: { 'u2_custom_visit.note': { readable: false } } },
            { extend: V1.set, package: VENDOR, objects: { u2_custom_visit: { allowRead: true } } },
          ],
        },
      });
      const result = await check.check({ packageId: VENDOR, manifest: vendorBody('2.0.0', V1) });
      if (result.outcome === 'stopped') throw new Error('stopped');
      return [result.outcome, result.adjustments?.map((f) => [f.class, f.name, f.cell ?? null, f.acknowledgement?.required ?? false])];
    };
    expect(await upgrade({})).toEqual(['clean', [['orphan_harmless', OLD, null, false]]]);
    expect(await upgrade({ u2_deal: { allowEdit: false } })).toEqual(['findings', [['orphan_tightening_lost', OLD, null, true]]]);
  });

  it('a cell on a field added to the app\'s object is judged against the object as it is served; one the incoming version drops keeps its finding', async () => {
    const fields = { amount: { type: 'number' }, stage: { type: 'text' }, code: { type: 'text' }, note: { type: 'text' } };
    const before = vendorBody('1.0.0', V1, { fields });
    const added = {
      ...pair, positionExtensions: [], objectExtensions: [{ extend: 'u2_deal', fields: { region__c: { type: 'text' }, stage__c: { type: 'text' } } }],
      permissionExtensions: [{
        extend: V1.set, package: VENDOR,
        fields: {
          'u2_deal.region__c': { readable: false }, 'u2_deal.stage__c': { editable: false }, 'u2_deal.created_by': { readable: false },
          'u2_deal.code': { readable: false }, 'u2_deal.note': { readable: false },
        },
      }],
    };
    const check = await boot({ installed: before, pair: added });
    // An upgrade that leaves the deal alone changes none of them.
    const same = await check.check({ packageId: VENDOR, manifest: vendorBody('1.0.1', V1, { fields }) });
    expect(same.outcome).toBe('clean');
    expect((same as { adjustments?: AccessAdjustmentFinding[] }).adjustments?.map((f) => [f.class, f.cell, f.unchanged])).toEqual(
      expect.arrayContaining([
        ['in_force_narrower_than_app', 'fields.u2_deal.region__c.readable', true],
        ['in_force_narrower_than_app', 'fields.u2_deal.stage__c.editable', true],
        ['in_force_narrower_than_app', 'fields.u2_deal.created_by.readable', true],
      ]),
    );
    // One that renames `code` and drops `note`: those two alone are gone, and the renamed one is asked.
    const { code: _code, note: _note, ...kept } = fields;
    const result = await check.check({
      packageId: VENDOR, manifest: vendorBody('2.0.0', V1, { fields: { ...kept, reference: { type: 'text', renamedFrom: ['code'] } } }),
    });
    expect(result.outcome).toBe('findings');
    if (result.outcome !== 'findings') return;
    expect(result.adjustments?.filter((f) => f.class.startsWith('orphan')).map((f) => [f.class, f.cell, f.renamedTo ?? null])).toEqual([
      ['orphan_tightening_lost', 'fields.u2_deal.code.readable', 'u2_deal.reference'],
      ['orphan_harmless', 'fields.u2_deal.note.readable', null],
    ]);
    expect(result.adjustments?.filter((f) => f.class === 'in_force_narrower_than_app').map((f) => f.cell).sort()).toEqual([
      'fields.u2_deal.created_by.readable', 'fields.u2_deal.region__c.readable', 'fields.u2_deal.stage__c.editable',
    ]);
    expect(result.findings.adjustments.map((f) => f.cell)).toEqual(['fields.u2_deal.code.readable']);
  });

  it('a registry read that throws stops the check — an unread adjustment is never "nothing to acknowledge"', async () => {
    const check = await boot({ installed: v1, pair });
    const registry = (engines[engines.length - 1] as any).registry;
    vi.spyOn(registry, 'getObjectExtensionsOf').mockImplementation(() => { throw new Error('registry offline'); });
    expect(await check.check({ packageId: VENDOR, manifest: v2 })).toMatchObject({
      outcome: 'stopped', stop: 'adjustments-unreadable', reading: 'the access adjustments in the registry', error: 'registry offline',
    });
  });
});

/**
 * [M1, contract review 7888817074] A multi-package artifact: every member's
 * pair is read, each base judged against its own body on both sides, as the
 * upgrade plan reads them. Before, only the artifact id's pair was read, so a
 * changed fail-open adjustment in another member's pair installed unasked.
 */
describe('[ADR-0168 D2] a multi-package artifact: the check reads every member\'s pair', () => {
  const MEMBER = 'com.acme.u2helper';
  const memberBody = (version: string, sharingModel: string) => ({
    id: MEMBER, name: 'U2 helper', version, type: 'app', namespace: 'u2h',
    objects: [{ name: 'u2h_note', label: 'Note', sharingModel, fields: { title: { type: 'text' } } }],
  });
  const bundle = (version: string, memberModel: string) => ({
    ...vendorBody(version, V1),
    packages: [{ manifest: { ...vendorBody(version, V1), sharingRules: [] } }, { manifest: memberBody(version, memberModel) }],
  });
  const memberPair = {
    id: `${MEMBER}.custom`, name: `${MEMBER}.custom`, version: '0.1.0', type: 'app', namespace: 'u2h_custom',
    dependencies: { [MEMBER]: '^1' },
    objectExtensions: [{ extend: 'u2h_note', sharingModel: 'public_read_write' }],
  };
  async function bootBundle() {
    const check = await boot({ pair: memberPair });
    (engines[engines.length - 1] as any).registerApp(memberBody('1.0.0', 'public_read'));
    return check;
  }
  const shape = (f: { class: string; type: string; name: string; package: string; cell?: string }) => [f.class, f.type, f.package, f.name, f.cell];

  it('a member\'s changed wider adjustment is listed and asked: the answer is findings, its token covers it', async () => {
    const check = await bootBundle();
    const result = await check.check({ packageId: VENDOR, manifest: bundle('2.0.0', 'private'), previousManifest: bundle('1.0.0', 'public_read') });
    expect(result.outcome).toBe('findings');
    if (result.outcome !== 'findings') return;
    expect(result.findings.adjustments.map(shape)).toEqual([['in_force_wider_than_app', 'object_extension', MEMBER, 'u2h_note', 'sharingModel']]);
    expect(result.findings.adjustments[0]).toMatchObject({ value: 'public_read_write', appValue: 'private', appValueBefore: 'public_read' });
    expect(result.findingSet).toBe(accessUpgradeDedupKey(result.findings));
  });

  it('a field another member of the artifact adds to the app\'s object is judged as the incoming member declares it', async () => {
    const extending = (fields: Record<string, unknown>) => ({ ...memberBody('1.0.0', 'public_read'), objectExtensions: [{ extend: 'u2_deal', fields }] });
    const artifact = (version: string, member: Record<string, unknown>) => ({
      ...vendorBody(version, V1), packages: [{ manifest: { ...vendorBody(version, V1), sharingRules: [] } }, { manifest: member }],
    });
    const check = await boot({
      pair: {
        id: `${VENDOR}.custom`, name: `${VENDOR}.custom`, version: '0.1.0', type: 'app', namespace: 'u2_custom', dependencies: { [VENDOR]: '^1' },
        permissionExtensions: [{ extend: V1.set, package: VENDOR, fields: { 'u2_deal.score': { readable: false }, 'u2_deal.grade': { readable: false } } }],
      },
    });
    const both = extending({ score: { type: 'text' }, grade: { type: 'text' } });
    (engines[engines.length - 1] as any).registerApp(both);
    const result = await check.check({
      packageId: VENDOR, manifest: artifact('2.0.0', extending({ score: { type: 'text' } })), previousManifest: artifact('1.0.0', both),
    });
    expect(result.outcome).toBe('clean');
    expect((result as { adjustments?: AccessAdjustmentFinding[] }).adjustments?.map((f) => [f.class, f.cell, f.unchanged ?? null])).toEqual([
      ['in_force_narrower_than_app', 'fields.u2_deal.score.readable', true],
      ['orphan_harmless', 'fields.u2_deal.grade.readable', null],
    ]);
  });

  it('CONTROL: the member\'s app value unchanged — listed, never asked; the answer is clean', async () => {
    const check = await bootBundle();
    const result = await check.check({ packageId: VENDOR, manifest: bundle('2.0.0', 'public_read'), previousManifest: bundle('1.0.0', 'public_read') });
    expect(result.outcome).toBe('clean');
    if (result.outcome !== 'clean') return;
    expect(result.adjustments?.map(shape)).toEqual([['in_force_wider_than_app', 'object_extension', MEMBER, 'u2h_note', 'sharingModel']]);
    expect(result.adjustments?.[0].acknowledgement?.required).toBe(false);
  });

  it('a member with no stored artifact body (the artifact id has no installed record): baselined on the registry, only the changed adjustment asked', async () => {
    const check = await bootBundle();
    const suite = { ...bundle('2.0.0', 'private'), id: 'com.acme.suite', name: 'Suite' };
    const result = await check.check({ packageId: 'com.acme.suite', manifest: suite });
    expect(result.outcome, JSON.stringify(result).slice(0, 1500)).toBe('findings');
    if (result.outcome !== 'findings') return;
    const { adjustments, ...rest } = result.findings;
    expect(adjustments.map(shape)).toEqual([['in_force_wider_than_app', 'object_extension', MEMBER, 'u2h_note', 'sharingModel']]);
    expect(adjustments[0]).toMatchObject({ appValueBefore: 'public_read' });
    expect(rest).toEqual({ orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], agentCeilingClamps: [], absent: expect.any(Array) });
  });

  it('CONTROL: the same reading with the member\'s app value unchanged is clean', async () => {
    const check = await bootBundle();
    const suite = { ...bundle('2.0.0', 'public_read'), id: 'com.acme.suite', name: 'Suite' };
    const result = await check.check({ packageId: 'com.acme.suite', manifest: suite });
    expect(result.outcome, JSON.stringify(result).slice(0, 1500)).toBe('clean');
  });

  it('[N7] a member the stored artifact lacks is baselined on the registry\'s record: unchanged there, clean', async () => {
    const check = await bootBundle();
    const previous = { ...vendorBody('1.0.0', V1), packages: [{ manifest: { ...vendorBody('1.0.0', V1), sharingRules: [] } }] };
    const result = await check.check({ packageId: VENDOR, manifest: bundle('2.0.0', 'public_read'), previousManifest: previous });
    expect(result.outcome).toBe('clean');
    if (result.outcome !== 'clean') return;
    expect(result.adjustments?.[0]).toMatchObject({ package: MEMBER, acknowledgement: { required: false } });
  });

  it('[N7] a member the upgrade removes is read, judged against an empty app: its adjustment is listed, never dropped', async () => {
    const check = await bootBundle();
    const incoming = { ...vendorBody('2.0.0', V1), packages: [{ manifest: { ...vendorBody('2.0.0', V1), sharingRules: [] } }] };
    const result = await check.check({ packageId: VENDOR, manifest: incoming, previousManifest: bundle('1.0.0', 'public_read') });
    expect(result.outcome).toBe('clean');
    if (result.outcome !== 'clean') return;
    expect(result.adjustments?.map((f) => [f.class, f.package, f.name])).toEqual([['orphan_harmless', MEMBER, 'u2h_note']]);
  });

  it('a member new in this upgrade, with no installed body anywhere: every fail-open finding of it is asked', async () => {
    const check = await bootBundle();
    const previous = { ...vendorBody('1.0.0', V1), packages: [{ manifest: { ...vendorBody('1.0.0', V1), sharingRules: [] } }] };
    const registry = (engines[engines.length - 1] as any).registry;
    const getPackage = registry.getPackage.bind(registry);
    vi.spyOn(registry, 'getPackage').mockImplementation((id: unknown) => (id === MEMBER ? undefined : getPackage(id)));
    const result = await check.check({ packageId: VENDOR, manifest: bundle('2.0.0', 'public_read'), previousManifest: previous });
    expect(result.outcome).toBe('findings');
    if (result.outcome !== 'findings') return;
    expect(result.findings.adjustments.map(shape)).toEqual([['in_force_wider_than_app', 'object_extension', MEMBER, 'u2h_note', 'sharingModel']]);
  });
});

/**
 * [ruling 7882563871] "New or changed against the installed version", exactly:
 * a fail-open finding is asked unless the same rows judged against the
 * installed version hold a finding with its identity (package, row type, row
 * name, cell, set) AND its judgement (class, value, app value, missing,
 * renamedTo, reason). No other class is ever asked.
 */
describe('accessAdjustmentsToAcknowledge', () => {
  const f = (over: Partial<AccessAdjustmentFinding>): AccessAdjustmentFinding => ({
    class: 'in_force_wider_than_app', type: 'object_extension', name: 'u2_deal', package: VENDOR, cell: 'sharingModel',
    value: 'public_read_write', appValue: 'private', requiresAcknowledgement: true, ...over,
  });
  const orphan = f({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'u2_lead', cell: undefined, value: undefined, appValue: undefined, missing: 'u2_lead', renamedTo: 'u2_team_lead' });

  it('identical before and after: not asked, whatever appValueBefore the plan carries', () => {
    expect(accessAdjustmentsToAcknowledge([f({}), orphan], [f({}), orphan])).toEqual([]);
  });
  it('absent before at its cell: asked (new)', () => {
    expect(accessAdjustmentsToAcknowledge([orphan], [f({ type: 'position_extension', name: 'u2_lead', cell: 'removeSets.u2_sales_rep', class: 'in_force_narrower_than_app' })])).toEqual([orphan]);
  });
  it('the same cell with another class, or the app value moved: asked (changed)', () => {
    const wider = f({ appValue: 'private', appValueBefore: 'public_read' });
    expect(accessAdjustmentsToAcknowledge([wider], [f({ appValue: 'public_read' })])).toEqual([wider]);
    expect(accessAdjustmentsToAcknowledge([f({})], [f({ class: 'in_force_narrower_than_app' })])).toEqual([f({})]);
    expect(accessAdjustmentsToAcknowledge([orphan], [{ ...orphan, renamedTo: 'u2_other' }])).toEqual([orphan]);
  });
  it('no other class is ever asked, new or not', () => {
    const vendorAdded = f({ class: 'vendor_added_set', cell: undefined, set: 'u2_quote_user', requiresAcknowledgement: false });
    const unreadable = f({ class: 'unreadable', reason: 'x', requiresAcknowledgement: false });
    expect(accessAdjustmentsToAcknowledge([vendorAdded, unreadable], [])).toEqual([]);
  });
  it('no installed version to compare: every fail-open finding is asked', () => {
    expect(accessAdjustmentsToAcknowledge([f({}), orphan], undefined)).toEqual([f({}), orphan]);
  });
});

describe('accessUpgradeDelta', () => {
  const empty = (): AccessUpgradeReport => ({
    orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], adjustments: [], agentCeilingClamps: [], absent: [],
  });

  it('keeps only what grew: a new candidate, a new missing name, a new uncovered field', () => {
    const before = empty();
    before.reEnablements.push({ type: 'permission', name: 'a', packageId: 'p', candidates: [{ name: 'b', positions: [] }] });
    before.brokenReferences.push({ type: 'permission', name: 's', missing: [{ kind: 'field', name: 'o.x' }] });
    before.uncoveredDenies.push({ managedSet: 'm', packageId: 'p', customerSet: 'c', object: 'o', fields: [{ field: 'o.x', denies: 'read' }] });
    const after = empty();
    after.reEnablements.push({
      type: 'permission', name: 'a', packageId: 'p', candidates: [{ name: 'b', positions: [] }, { name: 'c', positions: [] }],
    });
    after.brokenReferences.push({ type: 'permission', name: 's', missing: [{ kind: 'field', name: 'o.x' }, { kind: 'field', name: 'o.y' }] });
    after.uncoveredDenies.push({
      managedSet: 'm', packageId: 'p', customerSet: 'c', object: 'o',
      fields: [{ field: 'o.x', denies: 'read' }, { field: 'o.y', denies: 'edit' }],
    });
    const delta = accessUpgradeDelta(before, after);
    expect(delta.reEnablements[0].candidates).toEqual([{ name: 'c', positions: [] }]);
    expect(delta.brokenReferences[0].missing).toEqual([{ kind: 'field', name: 'o.y' }]);
    expect(delta.uncoveredDenies[0].fields).toEqual([{ field: 'o.y', denies: 'edit' }]);
  });

  it('an unchanged report has an empty delta', () => {
    const report = empty();
    report.orphans.push({ type: 'position', name: 'x', packageId: null, switchedOff: true });
    report.collisions.push({ rule: 'r', packageId: 'p', rowId: '1', organizationId: 'o' });
    const delta = accessUpgradeDelta(report, report);
    expect([delta.orphans, delta.collisions, delta.reEnablements, delta.brokenReferences, delta.uncoveredDenies]).toEqual([[], [], [], [], []]);
  });

  it('a report built by hand without `adjustments` is still taken, and the answer carries them empty', () => {
    // The shape a caller wrote before item 6 existed: no `adjustments` key at all.
    const handBuilt = (): Parameters<typeof accessUpgradeDelta>[0] => ({
      orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], absent: ['sys_sharing_rule'],
    });
    const before = handBuilt();
    const after = handBuilt();
    after.orphans.push({ type: 'position', name: 'x', packageId: null, switchedOff: true });
    expect('adjustments' in after).toBe(false);
    const delta = accessUpgradeDelta(before, after);
    expect(delta.orphans).toEqual([{ type: 'position', name: 'x', packageId: null, switchedOff: true }]);
    expect(delta.adjustments).toEqual([]);
    expect(delta.absent).toEqual(['sys_sharing_rule']);
  });
});
