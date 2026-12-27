// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3, D4.7] A customer's `permission_extension` over a REAL engine
 * registry and a started SecurityPlugin, read at every door that enforces a
 * permission set: the packages are registered through `ObjectQL.registerApp`
 * (a code pair's `permissionExtensions` reach the registry through the
 * collection seam, `METADATA_ARRAY_KEYS`), a stored row through the metadata
 * protocol's own registration (`registerStoredPermissionExtension`, what the
 * save door's write-through and every node's hydration call), and every
 * answer is asked of the registered `security` service — the member the REST
 * data, export, `/me/apps` and explain doors call — over grants the
 * authorization resolver reads (`resolveUserAuthzGrants`).
 *
 * The metadata is the card's (#41797): CRM's `crm_sales_user` distributed by
 * three positions; Showcase's `showcase_contributor` (budget fields),
 * `showcase_ops` (system permissions, tabs) and `showcase_member_default`
 * (`isDefault`). The rows are the card's S15, S16, S19 + S28.
 *
 * The engine's record reads (`find` / `findOne`) answer from in-memory tables
 * of the authorization objects; nothing else is a double.
 */

import { describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { resolveUserAuthzGrants, type SecurityCatalogReader } from '@objectstack/core';
import { registerStoredPermissionExtension } from '@objectstack/metadata-protocol';
import { describeAnchorForbiddenBits } from '@objectstack/spec/security';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { SecurityPlugin } from './security-plugin.js';
import { collectCatalogReferences, reportCatalogReferences } from './catalog-reference-report.js';
import { readAcceptedEveryoneSets } from './suggested-audience-bindings.js';
import { detectPackagedPermissionSetOverlays } from './packaged-permission-set-overlay-detection.js';

const ORG = 'org_1';
const CRM = 'com.example.crm';
const CRM_PAIR = 'com.example.crm.custom';
const SHOWCASE = 'com.example.showcase';
const SHOWCASE_PAIR = 'com.example.showcase.custom';
const LATER = '2099-01-16T00:00:00.000Z';

const manifest = (id: string, namespace: string, extra: Record<string, unknown> = {}) => ({
  id, name: id, version: '4.0.0', type: 'app', namespace, ...extra,
});
const field = (name: string) => ({ name, type: 'text' });
const object = (name: string, fields: string[]) => ({
  name, label: name, fields: Object.fromEntries(['name', ...fields].map((f) => [f, field(f)])),
});

const CRM_SALES_USER = {
  name: 'crm_sales_user', label: 'CRM sales user',
  objects: { crm_account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true } },
};
const crmApp = (salesUser: Record<string, unknown> = CRM_SALES_USER) => manifest(CRM, 'crm', {
  objects: [object('crm_account', ['amount']), object('crm_quote', [])],
  permissions: [salesUser],
  positions: ['crm_sales_rep', 'crm_sales_manager', 'crm_finance_approver']
    .map((name) => ({ name, label: name, permissionSets: ['crm_sales_user'] })),
});
const BUDGET_FIELDS = ['budget', 'spent', 'budget_remaining'];
const showcaseApp = (contributor: Record<string, unknown> = {}, ops: Record<string, unknown> = {}, memberDefaultGrants: Record<string, unknown> = {}) => manifest(SHOWCASE, 'showcase', {
  objects: [object('showcase_project', BUDGET_FIELDS), object('showcase_inquiry', [])],
  permissions: [
    {
      name: 'showcase_contributor', label: 'Contributor',
      objects: { showcase_project: { allowRead: true } },
      fields: Object.fromEntries(BUDGET_FIELDS.map((f) => [`showcase_project.${f}`, { readable: true, editable: false }])),
      ...contributor,
    },
    {
      name: 'showcase_ops', label: 'Ops',
      objects: { showcase_project: { allowRead: true } },
      systemPermissions: ['setup.access', 'showcase.export_data'],
      tabPermissions: { showcase_app: 'visible' },
      ...ops,
    },
    {
      name: 'showcase_member_default', label: 'Member default', isDefault: true,
      objects: { showcase_inquiry: { allowRead: true, allowCreate: true, ...memberDefaultGrants } },
    },
  ],
});

/** S15 — the CRM pair's row: the account export taken away. */
const S15 = { extend: 'crm_sales_user', package: CRM, basedOn: '4.0.0', objects: { crm_account: { allowExport: false } } };
/** S16 — the Showcase pair's row: the three budget fields hidden. */
const S16 = {
  extend: 'showcase_contributor', package: SHOWCASE,
  fields: Object.fromEntries(BUDGET_FIELDS.map((f) => [`showcase_project.${f}`, { readable: false }])),
};
/** S19 + S28 — one row per set: a system permission removed, the app's tab hidden. */
const S19_S28 = {
  extend: 'showcase_ops', package: SHOWCASE,
  systemPermissions: { remove: ['setup.access'] }, tabPermissions: { showcase_app: 'hidden' },
};

type Row = Record<string, unknown>;

const TABLES = (): Record<string, Row[]> => ({
  sys_user: ['u_rep', 'u_mgr', 'u_fin', 'u_temp', 'u_show', 'u_agent'].map((id) => ({ id, email: `${id}@example.com` })),
  sys_member: ['u_rep', 'u_mgr', 'u_fin', 'u_temp', 'u_show', 'u_agent'].map((user_id) => ({ user_id, organization_id: ORG, role: 'member' })),
  sys_user_position: [
    { id: 'p1', user_id: 'u_rep', position: 'crm_sales_rep', organization_id: ORG },
    { id: 'p2', user_id: 'u_mgr', position: 'crm_sales_manager', organization_id: ORG },
    { id: 'p3', user_id: 'u_fin', position: 'crm_finance_approver', organization_id: ORG },
  ],
  sys_user_permission_set: [
    // S40 — a personal exception: one person, until a date, not an extension.
    { id: 'g1', user_id: 'u_temp', organization_id: ORG, permission_set: 'crm_sales_user', permission_set_package: CRM, valid_until: LATER, reason: 'covering a week' },
    { id: 'g2', user_id: 'u_show', organization_id: ORG, permission_set: 'showcase_contributor', permission_set_package: SHOWCASE },
    { id: 'g3', user_id: 'u_show', organization_id: ORG, permission_set: 'showcase_ops', permission_set_package: SHOWCASE },
    { id: 'g4', user_id: 'u_agent', organization_id: ORG, permission_set: 'crm_sales_user', permission_set_package: CRM },
  ],
});

function matches(row: Row, where: any): boolean {
  return Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`engine double: unsupported operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v === null) return (row[k] ?? null) === null;
    return row[k] === v;
  });
}

interface Node {
  engine: ObjectQL;
  plugin: any;
  security: any;
  catalog: () => SecurityCatalogReader;
  logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn>; debug: ReturnType<typeof vi.fn> };
  /** Run the plugin's `kernel:ready` handlers in order, as a started kernel does. */
  ready: () => Promise<void>;
  /** Fire the `metadata:reloaded` announcement this node's plugin subscribed to (a peer's replayed change). */
  reloaded: () => void;
}

/**
 * One node: the CRM and Showcase apps, each pair with what it carries in code,
 * and a started SecurityPlugin whose catalog is bound in `start()`.
 */
async function boot(opts: { crmPair?: Row; showcasePair?: Row; salesUser?: Row; contributor?: Row; ops?: Row; memberDefaultGrants?: Row; tables?: Record<string, Row[]>; fallbackPermissionSet?: string } = {}): Promise<Node> {
  const engine = new ObjectQL();
  (engine.registry as { logLevel?: string }).logLevel = 'silent';
  engine.registerApp(crmApp(opts.salesUser));
  engine.registerApp(showcaseApp(opts.contributor, opts.ops, opts.memberDefaultGrants));
  if (opts.crmPair) engine.registerApp(manifest(CRM_PAIR, 'crm_custom', { dependencies: { [CRM]: '^4.0.0' }, ...opts.crmPair }));
  if (opts.showcasePair) engine.registerApp(manifest(SHOWCASE_PAIR, 'showcase_custom', { dependencies: { [SHOWCASE]: '^4.0.0' }, ...opts.showcasePair }));
  const tables = { ...TABLES(), ...opts.tables };
  Object.assign(engine as any, {
    find: async (name: string, q: any) => {
      const rows = (tables[name] ?? []).filter((r) => matches(r, q?.where));
      return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
    },
    findOne: async (name: string, q?: EngineFindOneQueryInput) => {
      assertEngineFindOnePredicate(name, q);
      return (tables[name] ?? []).find((r) => matches(r, (q as any)?.where)) ?? null;
    },
  });
  const hooks = new Map<string, Array<() => unknown>>();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const registered: Record<string, unknown> = {};
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: { get: async () => null, list: async () => [] },
  };
  const ctx: any = {
    logger,
    registerService: (name: string, svc: unknown) => { registered[name] = svc; },
    hook: (name: string, fn: () => unknown) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: opts.fallbackPermissionSet ?? null } as any);
  await plugin.init(ctx);
  await plugin.start(ctx);
  const { securityCatalogReaderOf } = await import('@objectstack/core');
  return {
    engine, plugin, security: registered.security, logger,
    catalog: () => securityCatalogReaderOf(engine)!,
    ready: async () => { for (const fn of hooks.get('kernel:ready') ?? []) await fn(); },
    reloaded: () => { for (const fn of hooks.get('metadata:reloaded') ?? []) fn(); },
  };
}

/** The execution context a request of `userId` carries, as the resolver builds it. */
async function contextOf(node: Node, userId: string, extra: Row = {}) {
  const authz = await resolveUserAuthzGrants(node.engine as never, userId, { tenantId: ORG });
  return {
    userId, tenantId: ORG,
    positions: authz.positions, permissions: authz.permissions, permissionSetAddresses: authz.permissionSetAddresses,
    ...extra,
  };
}

/** Each surface's answer for one user on the account, as the doors ask it. */
async function accountAnswers(node: Node, userId: string) {
  const ctx = await contextOf(node, userId);
  const effective = await node.security.getEffectiveObjectPermissions(ctx);
  return {
    read: await node.security.canReadObject('crm_account', ctx),
    update: await node.security.canWriteObject('crm_account', 'update', ctx),
    export: await node.security.canExport('crm_account', ctx),
    effectiveExport: effective.crm_account?.allowExport === true,
    effectiveEdit: effective.crm_account?.allowEdit === true,
  };
}

const SYSTEM_CALLER = { isSystem: true, tenantId: ORG };
const explained = (node: Node, userId: string, operation: string, obj = 'crm_account') =>
  node.security.explain({ object: obj, operation, userId }, SYSTEM_CALLER);

const SALES = ['u_rep', 'u_mgr', 'u_fin'];

describe('[ADR-0168 D3.3] acceptance 1 — S15 at every enforcing surface, members of all three sales positions', () => {
  it('CONTROL: with no row, each of them exports accounts and edits them', async () => {
    const node = await boot();
    for (const user of SALES) {
      expect(await accountAnswers(node, user), user).toEqual({ read: true, update: true, export: true, effectiveExport: true, effectiveEdit: true });
    }
  });

  it('query, export and the per-object map: the export is refused, every other operation unchanged', async () => {
    const node = await boot({ crmPair: { permissionExtensions: [S15] } });
    for (const user of SALES) {
      expect(await accountAnswers(node, user), user).toEqual({ read: true, update: true, export: false, effectiveExport: false, effectiveEdit: true });
    }
  });

  it('explain answers what enforcement does: export refused, update allowed', async () => {
    const node = await boot({ crmPair: { permissionExtensions: [S15] } });
    for (const user of SALES) {
      expect((await explained(node, user, 'export')).allowed, user).toBe(false);
      expect((await explained(node, user, 'update')).allowed, user).toBe(true);
    }
    const control = await boot();
    expect((await explained(control, 'u_rep', 'export')).allowed).toBe(true);
  });

  it('S16 field masking: the three budget fields are not readable; the name still is', async () => {
    const control = await boot();
    const before = await control.security.getReadableFields('showcase_project', await contextOf(control, 'u_show'));
    for (const f of BUDGET_FIELDS) expect(before ?? BUDGET_FIELDS, `control ${f}`).toContain(f);

    const node = await boot();
    expect(registerStoredPermissionExtension(node.engine.registry as never, S16, SHOWCASE_PAIR, 'showcase_contributor')).toBe(true);
    const readable: string[] | undefined = await node.security.getReadableFields('showcase_project', await contextOf(node, 'u_show'));
    expect(readable).toBeDefined();
    expect(readable).toContain('name');
    for (const f of BUDGET_FIELDS) expect(readable, f).not.toContain(f);
  });

  it('S19 / S28 app list: the sets `/me/apps` filters with carry the composed system permissions and tabs', async () => {
    const node = await boot();
    registerStoredPermissionExtension(node.engine.registry as never, S19_S28, SHOWCASE_PAIR, 'showcase_ops');
    const sets: Row[] = await node.security.resolvePermissionSetsForContext(await contextOf(node, 'u_show'));
    const ops = sets.find((s) => s.name === 'showcase_ops')!;
    expect(ops.systemPermissions).toEqual(['showcase.export_data']);
    expect(ops.tabPermissions).toEqual({ showcase_app: 'hidden' });
    expect(node.plugin.permissionEvaluator.getSystemPermissions(sets as never).has('setup.access')).toBe(false);
  });
});

describe('[ADR-0168 D4.7] acceptance 2 — the S15 row made unreadable (an unknown cell name)', () => {
  const UNREADABLE = { ...S15, objects: { crm_account: { allowExport: false, allowTeleport: true } } };

  it('the set grants nothing: no read, no edit, and the export is NOT allowed again', async () => {
    const node = await boot();
    registerStoredPermissionExtension(node.engine.registry as never, UNREADABLE, CRM_PAIR, 'crm_sales_user');
    for (const user of SALES) {
      expect(await accountAnswers(node, user), user).toEqual({ read: false, update: false, export: false, effectiveExport: false, effectiveEdit: false });
    }
    expect((await explained(node, 'u_rep', 'export')).allowed).toBe(false);
  });

  it('the boot log names the set and the pair, and the readable list carries it', async () => {
    const node = await boot();
    registerStoredPermissionExtension(node.engine.registry as never, UNREADABLE, CRM_PAIR, 'crm_sales_user');
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const report = await reportCatalogReferences({ getObject: () => undefined, find: async () => [] } as never, { catalog: node.catalog(), logger });
    expect(report.permissionExtensions).toEqual([
      expect.objectContaining({ permissionSet: 'crm_sales_user', status: 'unreadable', packageId: CRM_PAIR }),
    ]);
    const said = logger.error.mock.calls.find(([msg]) => String(msg).includes('`permission_extension`'));
    expect(said).toBeDefined();
    expect(said![2].permissionSets).toEqual(['crm_sales_user']);
    expect(JSON.stringify(said![2].permissionExtensions)).toContain(CRM_PAIR);
  });

  it('CONTROL: a readable row is not reported', async () => {
    const node = await boot({ crmPair: { permissionExtensions: [S15] } });
    const report = await collectCatalogReferences({ getObject: () => undefined, find: async () => [] } as never, { catalog: node.catalog() });
    expect(report.permissionExtensions).toBeUndefined();
  });
});

describe('[ADR-0168 D4.7] the closed set keeps the app\'s row policies', () => {
  const OWN_ACCOUNTS = { name: 'own_accounts', object: 'crm_account', operation: 'select', using: 'owner_id == current_user.id' };
  const salesUser = { ...CRM_SALES_USER, rowLevelSecurity: [OWN_ACCOUNTS] };
  const reader = { name: 'crm_account_reader', label: 'Account reader', objects: { crm_account: { allowRead: true } } };
  const UNREADABLE = { ...S15, objects: { crm_account: { allowExport: false, allowTeleport: true } } };

  const collected = async (node: Node) => {
    const ctx = await contextOf(node, 'u_agent');
    const held: Row[] = await node.security.resolvePermissionSetsForContext(ctx);
    const policies = node.plugin.collectRLSPolicies([...held, reader], 'crm_account', 'find', ctx.positions, ctx);
    return { closed: held.find((s) => s.name === 'crm_sales_user'), policies: (policies as Row[]).map((p) => p.name) };
  };

  it('CONTROL: with no row, the app\'s row policies are collected', async () => {
    const node = await boot({ salesUser });
    expect((await collected(node)).policies).toEqual(['own_accounts']);
  });

  it('with the row unreadable, the app\'s row policies are collected as before', async () => {
    const node = await boot({ salesUser });
    registerStoredPermissionExtension(node.engine.registry as never, UNREADABLE, CRM_PAIR, 'crm_sales_user');
    const { closed, policies } = await collected(node);
    expect(closed?.objects).toEqual({});
    expect(closed?.rowLevelSecurity).toEqual([OWN_ACCOUNTS]);
    expect(policies).toEqual(['own_accounts']);
  });
});

describe('[ADR-0168 D4.7] the closed set keeps its field denials beside another held set', () => {
  const OBJECT = 'showcase_project';
  const key = (f: string) => `${OBJECT}.${f}`;
  // The app's set hides `budget`, locks `spent` and opens `budget_remaining`; the
  // other held set grants the object and names no field.
  const contributor = {
    objects: { [OBJECT]: { allowRead: true, allowEdit: true } },
    fields: {
      [key('budget')]: { readable: false, editable: false },
      [key('spent')]: { readable: true, editable: false },
      [key('budget_remaining')]: { readable: true, editable: true },
    },
    tabPermissions: { showcase_app: 'visible', showcase_admin: 'hidden' },
  };
  const ops = { objects: { [OBJECT]: { allowRead: true, allowEdit: true } } };
  const BASE = { extend: 'showcase_contributor', package: SHOWCASE };
  const BAD_CELL = { objects: { [OBJECT]: { allowTeleport: true } } };

  const served = async (row: unknown, sets: { contributor?: Row; ops?: Row } = {}) => {
    const node = await boot({ contributor: { ...contributor, ...sets.contributor }, ops: { ...ops, ...sets.ops } });
    if (row !== undefined) registerStoredPermissionExtension(node.engine.registry as never, row, SHOWCASE_PAIR, 'showcase_contributor');
    const ctx = await contextOf(node, 'u_show');
    const held: Row[] = await node.security.resolvePermissionSetsForContext(ctx);
    const mask = node.plugin.permissionEvaluator.getFieldPermissions(OBJECT, held) as Record<string, { readable: boolean; editable: boolean }>;
    const readable: string[] = (await node.security.getReadableFields(OBJECT, ctx)) ?? ['name', ...BUDGET_FIELDS];
    return {
      node,
      closed: held.find((s) => s.name === 'showcase_contributor')!,
      readable: readable.filter((f) => BUDGET_FIELDS.includes(f)).sort(),
      editable: BUDGET_FIELDS.filter((f) => mask[f]?.editable !== false).sort(),
    };
  };

  it('CONTROL: with no row, the app\'s hidden field is not readable and its locked field not editable', async () => {
    const { readable, editable } = await served(undefined);
    expect(readable).toEqual(['budget_remaining', 'spent']);
    expect(editable).toEqual(['budget_remaining']);
  });

  it('names read: the app\'s hidden and locked fields and every field the row names stay closed; no other field does', async () => {
    const unnamed = await served({ ...BASE, ...BAD_CELL, fields: {} });
    expect(unnamed.readable).toEqual(['budget_remaining']);
    expect(unnamed.editable).toEqual(['budget_remaining']);
    const named = await served({ ...BASE, ...BAD_CELL, fields: { [key('budget_remaining')]: { readable: false } } });
    expect(named.readable).toEqual([]);
    expect(named.editable).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['no `fields`', { ...BASE, ...BAD_CELL }],
    ['`fields` is a list', { ...BASE, fields: [key('budget_remaining')] }],
    ['`fields` is null', { ...BASE, fields: null }],
    ['the body is not an object', 0],
  ])('names not read (%s): every field the app\'s set names stays closed, and the object does not', async (_label, row) => {
    const { node, readable, editable } = await served(row);
    expect(readable).toEqual([]);
    expect(editable).toEqual([]);
    const ctx = await contextOf(node, 'u_show');
    expect(await node.security.canReadObject(OBJECT, ctx)).toBe(true);
    expect(await node.security.getReadableFields(OBJECT, ctx)).toContain('name');
  });

  it('the app\'s hidden tab stays hidden, and no tab the app shows is kept', async () => {
    const { closed } = await served({ ...BASE, ...BAD_CELL });
    expect(closed.tabPermissions).toEqual({ showcase_admin: 'hidden' });
    expect(closed.objects).toEqual({});
  });

  it('a tab the row names stays hidden too when its `tabPermissions` is a record; otherwise the app\'s hidden tab alone', async () => {
    const tabsOf = async (tabPermissions: unknown) =>
      (await served({ ...BASE, ...BAD_CELL, tabPermissions })).closed.tabPermissions;
    expect(await tabsOf({ showcase_app: 'hidden' })).toEqual({ showcase_admin: 'hidden', showcase_app: 'hidden' });
    expect(await tabsOf(['showcase_app'])).toEqual({ showcase_admin: 'hidden' });
  });

  it('a set whose own bit reads every field keeps its reads and loses the edits; explain names the unreadable adjustment', async () => {
    const { node, readable, editable } = await served(
      { ...BASE, ...BAD_CELL }, { ops: { objects: { [OBJECT]: { allowRead: true, allowEdit: true, viewAllFields: true } } } },
    );
    expect(readable).toEqual([...BUDGET_FIELDS].sort());
    expect(editable).toEqual([]);
    const fls = (await explained(node, 'u_show', 'update', OBJECT)).layers.find((l: Row) => l.layer === 'fls');
    expect(fls.detail).toContain('"showcase_contributor"');
    expect(fls.detail).toContain(SHOWCASE_PAIR);
    expect(fls.detail).toContain('cannot be read');
    for (const f of BUDGET_FIELDS) expect(fls.detail).toContain(f);
  });

  it('CONTROL: explain names no unreadable adjustment where the row is readable or absent', async () => {
    for (const row of [undefined, { ...BASE, fields: { [key('budget_remaining')]: { readable: false } } }]) {
      const { node } = await served(row);
      const fls = (await explained(node, 'u_show', 'read', OBJECT)).layers.find((l: Row) => l.layer === 'fls');
      expect(fls.detail).not.toContain('cannot be read');
    }
  });
});

describe('[ADR-0168 R5] acceptance 3 — two nodes: a row saved on one is enforced by the other on its next request', () => {
  it('node B, warm with the app value, serves the row once the change reaches it', async () => {
    const nodeA = await boot();
    const nodeB = await boot();
    // B serves a request first: its per-request memo holds the app's value.
    expect((await accountAnswers(nodeB, 'u_rep')).export).toBe(true);
    // Saved on A: the save door's write-through registers it there…
    registerStoredPermissionExtension(nodeA.engine.registry as never, S15, CRM_PAIR, 'crm_sales_user');
    expect((await accountAnswers(nodeA, 'u_rep')).export).toBe(false);
    // …and B hydrates the stored row from the shared store on the replayed change.
    registerStoredPermissionExtension(nodeB.engine.registry as never, S15, CRM_PAIR, 'crm_sales_user');
    nodeB.reloaded();
    expect((await accountAnswers(nodeB, 'u_rep')).export).toBe(false);
  });
});

describe('[ADR-0168 D4 decision 2] acceptance 4 — S33: an upgraded app definition is in force, the patched cell unchanged', () => {
  it('the app adds crm_quote to crm_sales_user: quotes are readable; the account export stays refused; the row is untouched', async () => {
    const row = JSON.parse(JSON.stringify(S15));
    const upgraded = { ...CRM_SALES_USER, objects: { ...CRM_SALES_USER.objects, crm_quote: { allowRead: true } } };
    const node = await boot({ crmPair: { permissionExtensions: [row] }, salesUser: upgraded });
    const ctx = await contextOf(node, 'u_rep');
    expect(await node.security.canReadObject('crm_quote', ctx)).toBe(true);
    expect(await node.security.canExport('crm_account', ctx)).toBe(false);
    expect(row).toEqual(S15);
  });
});

describe('[ADR-0090 D7] acceptance 5 — S2: accepting an everyone suggestion judges the composed content', () => {
  const deployment = { posture: 'isolated' as const, acceptedDefaultPermissionSets: ['showcase_member_default'] };

  it('a patch that adds a high-privilege bit makes the set unacceptable — withheld, as forbidden', async () => {
    const node = await boot({
      showcasePair: { permissionExtensions: [{ extend: 'showcase_member_default', package: SHOWCASE, objects: { showcase_inquiry: { allowDelete: true } } }] },
    });
    const out = await readAcceptedEveryoneSets(node.engine, undefined, deployment);
    expect(out.accepted).toEqual([]);
    expect(out.withheld).toEqual([expect.objectContaining({ set: 'showcase_member_default', forbidden: true })]);
    expect(out.withheld[0].reason).toContain("delete/purge/transfer on 'showcase_inquiry'");
  });

  it('CONTROL: the card\'s S2 row (create taken away) stays acceptable, and its body is the composed one', async () => {
    const node = await boot({
      showcasePair: { permissionExtensions: [{ extend: 'showcase_member_default', package: SHOWCASE, basedOn: '0.1.0', objects: { showcase_inquiry: { allowCreate: false } } }] },
    });
    const out = await readAcceptedEveryoneSets(node.engine, undefined, deployment);
    expect(out.accepted).toEqual(['showcase_member_default']);
    const entry = await node.catalog().resolve('permission', 'showcase_member_default', { packageId: SHOWCASE, holderOnly: true });
    expect((entry!.definition.objects as Row).showcase_inquiry).toEqual({ allowRead: true, allowCreate: false });
    expect(describeAnchorForbiddenBits(entry!.definition, 'everyone')).toBeNull();
  });
});

describe('[ADR-0090 D5] a delete, purge or transfer class grant never sits on the everyone anchor', () => {
  const ORG_DEFAULT = 'org_default';
  const BASELINE = ['crm_sales_user', 'member_default'];
  const accepted = {
    sys_organization: [{ id: ORG_DEFAULT, slug: 'default' }],
    sys_audience_binding_suggestion: [{
      id: 's1', organization_id: ORG_DEFAULT, package_id: SHOWCASE, permission_set_name: 'showcase_member_default',
      anchor: 'everyone', status: 'confirmed', deployment_decision: true,
    }],
  };
  /** The sets `everyone` names, and what the log said of the accepted set, once the boot derived the anchor. */
  const derivedAtBoot = async (memberDefaultGrants: Row, showcasePair?: Row) => {
    const node = await boot({ fallbackPermissionSet: 'crm_sales_user', memberDefaultGrants, showcasePair, tables: accepted });
    // The identity objects `kernel:ready` asks a kernel for.
    node.engine.registerApp(manifest('com.example.identity', 'sys', { objects: ['sys_user', 'sys_member'].map((name) => object(name, [])) }));
    await node.ready();
    const line = (level: 'warn' | 'error') => node.logger[level].mock.calls
      .map(([msg]) => String(msg)).filter((msg) => msg.includes("does not carry the accepted set 'showcase_member_default'"));
    return {
      names: ((node.engine.registry as any).getItem('position', 'everyone')?.permissionSets ?? []) as string[],
      errors: line('error'), warns: line('warn'),
    };
  };

  it.each(['allowDelete', 'manageRecycleBin'])('an accepted set that carries %s is withheld whole at boot, and the log says so', async (grant) => {
    const { names, errors, warns } = await derivedAtBoot({ [grant]: true });
    // The deployment's own baseline stays; the accepted set is left out whole.
    expect(names).toEqual(BASELINE);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("delete/purge/transfer on 'showcase_inquiry'");
    expect(warns).toEqual([]);
  });

  it('an accepted set whose adjustment turns the grant off is named', async () => {
    const off = { extend: 'showcase_member_default', package: SHOWCASE, objects: { showcase_inquiry: { manageRecycleBin: false } } };
    const { names, errors, warns } = await derivedAtBoot({ manageRecycleBin: true }, { permissionExtensions: [off] });
    expect(names).toEqual([...BASELINE, 'showcase_member_default']);
    expect([...errors, ...warns]).toEqual([]);
  });

  it('CONTROL: an accepted set that carries allowRestoreOwnDeleted is named', async () => {
    const { names, errors, warns } = await derivedAtBoot({ allowRestoreOwnDeleted: true });
    expect(names).toEqual([...BASELINE, 'showcase_member_default']);
    expect([...errors, ...warns]).toEqual([]);
  });
});

describe('[ADR-0168 D3.3, design §6.2 row 8] the everyone baseline judges an adjusted app default set on its composed body', () => {
  const ADDS_DELETE = { extend: 'showcase_member_default', package: SHOWCASE, objects: { showcase_inquiry: { allowDelete: true } } };
  const everyoneNames = (node: Node) =>
    ((node.engine.registry as any).getItem('position', 'everyone')?.permissionSets ?? []) as string[];

  it('the app\'s isDefault set handed to the plugin as its baseline is withheld once its pair adds a high-privilege bit', async () => {
    const node = await boot({ fallbackPermissionSet: 'showcase_member_default', showcasePair: { permissionExtensions: [ADDS_DELETE] } });
    await node.plugin.declareEveryone(node.logger);
    const said = node.logger.warn.mock.calls.find(([msg, meta]) =>
      String(msg).includes('does not name a baseline set') && meta?.set === 'showcase_member_default');
    expect(said?.[1].offending).toContain("delete/purge/transfer on 'showcase_inquiry'");
    expect(everyoneNames(node)).not.toContain('showcase_member_default');
  });

  it('CONTROL: unadjusted, the same set is named by the anchor as before', async () => {
    const node = await boot({ fallbackPermissionSet: 'showcase_member_default' });
    await node.plugin.declareEveryone(node.logger);
    expect(node.logger.warn.mock.calls.some(([msg, meta]) =>
      String(msg).includes('does not name a baseline set') && meta?.set === 'showcase_member_default')).toBe(false);
    expect(everyoneNames(node)).toContain('showcase_member_default');
  });
});

describe('[ADR-0168 D3.3] scope 5 — Setup\'s description of the set in force, through the registered service', () => {
  it('describePermissionSetUsage carries the composed set and each cell\'s source; an unadjusted set says none', async () => {
    const node = await boot({ crmPair: { permissionExtensions: [S15] } });
    const [sales, contributor] = await node.security.describePermissionSetUsage(['crm_sales_user', 'showcase_contributor'], SYSTEM_CALLER);
    expect(sales.adjustment).toMatchObject({ status: 'adjusted', adjusted: true, packageId: CRM_PAIR });
    expect(sales.adjustment.composed.objects.crm_account.allowExport).toBe(false);
    expect(sales.adjustment.cells).toContainEqual({ kind: 'object', target: 'crm_account', cell: 'allowExport', value: false, source: 'adjusted', appValue: true });
    expect(contributor.adjustment).toEqual({ status: 'none', adjusted: false, cells: [] });
  });
});

describe('[ADR-0168 D3.3] acceptance 6 — S40: a personal exception grants the composed set', () => {
  it('the person holding crm_sales_user until a date is refused the export and keeps the edit', async () => {
    const node = await boot({ crmPair: { permissionExtensions: [S15] } });
    expect(await accountAnswers(node, 'u_temp')).toEqual({ read: true, update: true, export: false, effectiveExport: false, effectiveEdit: true });
    const control = await boot();
    expect((await accountAnswers(control, 'u_temp')).export).toBe(true);
  });
});

describe('[ADR-0151 D3] acceptance 7 — the agent ceiling is applied after composition; a patch cannot lift it', () => {
  it('a patch granting transfer (the destructive class), Modify All and a system permission reaches an agent principal with all three cleared', async () => {
    const node = await boot({
      crmPair: {
        permissionExtensions: [{
          extend: 'crm_sales_user', package: CRM,
          objects: { crm_account: { allowDelete: true, allowTransfer: true, modifyAllRecords: true } },
          systemPermissions: { add: ['manage_users'] },
        }],
      },
    });
    const person = await node.security.resolvePermissionSetsForContext(await contextOf(node, 'u_agent'));
    // The composition itself is in force for a person…
    expect((person.find((s: Row) => s.name === 'crm_sales_user').objects as Row).crm_account).toMatchObject({ allowTransfer: true, modifyAllRecords: true });
    // …and the agent's ceiling clears it after.
    const agent = await node.security.resolvePermissionSetsForContext(await contextOf(node, 'u_agent', { principalKind: 'agent' }));
    const set = agent.find((s: Row) => s.name === 'crm_sales_user');
    expect(set.objects.crm_account.allowTransfer).not.toBe(true);
    expect(set.objects.crm_account.modifyAllRecords).not.toBe(true);
    expect(set.systemPermissions ?? []).toEqual([]);
    // The CRUD bits under the ceiling are the composed ones.
    expect(set.objects.crm_account).toMatchObject({ allowRead: true, allowEdit: true, allowExport: true });
  });
});

describe('[ADR-0168 D3.3, row 17] acceptance 9 — the overlay reading ignores a permission_extension row', () => {
  it('the packaged-permission-set overlay reading lists no permission_extension row; a permission row is listed (control)', async () => {
    const node = await boot();
    const rows = [
      { id: 'r1', type: 'permission_extension', name: 'crm_sales_user', state: 'active', package_id: CRM_PAIR },
      { id: 'r2', type: 'permission', name: 'crm_sales_user', state: 'active', package_id: null },
    ];
    const find = async (_object: string, opts: { where?: { type?: string } }) => rows.filter((r) => r.type === opts?.where?.type);
    const reading = await detectPackagedPermissionSetOverlays({ registry: node.engine.registry, find } as never);
    expect(reading.findings.map((f: any) => f.overlayIds)).toEqual([['r2']]);
  });

  it('the cold boot\'s environment-holder check names no conflict for the pair\'s stored row', async () => {
    const node = await boot();
    registerStoredPermissionExtension(node.engine.registry as never, S15, CRM_PAIR, 'crm_sales_user');
    const conflicts = (node.engine.registry as unknown as { environmentHeldSecurityCatalogConflicts: () => unknown[] })
      .environmentHeldSecurityCatalogConflicts();
    expect(conflicts).toEqual([]);
  });
});
