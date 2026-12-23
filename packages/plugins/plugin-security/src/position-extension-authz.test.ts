// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2, D4.7, M3] A customer's `position_extension` over a REAL
 * engine: the packages are registered through `ObjectQL.registerApp` (a code
 * pair's `positionExtensions` reach the registry through the collection seam,
 * `METADATA_ARRAY_KEYS`), a stored row through the metadata protocol's own
 * registration (`registerStoredPositionExtension`, what the save door's
 * write-through and the boot hydration call), and every answer is read where
 * authorization reads it: `readPositionGrantsInForce` (the resolver's §6a/§6b
 * reading), the catalog's set bodies, the delegated-administration gate and
 * the boot reference report.
 *
 * The packages are the card's scenarios: the CRM app declares three positions
 * that each distribute `crm_sales_user`; Showcase ships `showcase_contributor`
 * (edit Showcase tasks); a second package of another namespace ships its own
 * `crm_sales_user` (difference D's namesake).
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { resolveThrownHttpError } from '@objectstack/types';
import {
  bindSecurityCatalogReader,
  createSecurityCatalogReader,
  positionGrantedSetsByName,
  readPositionGrantsInForce,
  type SecurityCatalogReader,
} from '@objectstack/core';
import { registerStoredPositionExtension, resyncStoredPositionExtensions } from '@objectstack/metadata-protocol';
import { DelegatedAdminGate } from './delegated-admin-gate.js';
import { collectCatalogReferences } from './catalog-reference-report.js';
import { detectPackagedPermissionSetOverlays } from './packaged-permission-set-overlay-detection.js';
import { registerAgentCeilingGrantRefusal } from './agent-ceiling-grant-refusal.js';

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const SHOWCASE = 'com.example.showcase';
const NAMESAKE = 'com.other.sales';

const manifest = (id: string, namespace: string, extra: Record<string, unknown> = {}) => ({
  id, name: id, version: '4.0.0', type: 'app', namespace, ...extra,
});

const CRM_SALES_USER = {
  name: 'crm_sales_user', label: 'CRM sales user',
  objects: { crm_account: { allowRead: true, allowCreate: true, allowEdit: true } },
};
const SHOWCASE_CONTRIBUTOR = {
  name: 'showcase_contributor', label: 'Showcase contributor',
  objects: { showcase_task: { allowRead: true, allowCreate: true, allowEdit: true } },
};

const crmApp = (positions: Array<{ name: string; permissionSets: string[] }>) => manifest(CRM, 'crm', {
  permissions: [CRM_SALES_USER, { name: 'crm_quote_user', label: 'CRM quotes', objects: { crm_quote: { allowRead: true } } }],
  positions: positions.map((p) => ({ label: p.name, ...p })),
});
const CRM_POSITIONS = [
  { name: 'crm_sales_rep', permissionSets: ['crm_sales_user'] },
  { name: 'crm_sales_manager', permissionSets: ['crm_sales_user'] },
  { name: 'crm_finance_approver', permissionSets: ['crm_sales_user'] },
];

let engine: ObjectQL;
let catalog: SecurityCatalogReader;
const NO_METADATA = { get: () => undefined, list: () => [] };

/** The engine's ql as the resolver reads it: its registry, and no stored rows. */
const ql = () => engine as unknown as { registry: unknown; find: (...a: unknown[]) => Promise<unknown[]> };

function boot(pair?: Record<string, unknown>, crmPositions = CRM_POSITIONS, namesake = true): void {
  engine = new ObjectQL();
  (engine.registry as { logLevel?: string }).logLevel = 'silent';
  engine.registerApp(crmApp(crmPositions));
  engine.registerApp(manifest(SHOWCASE, 'showcase', { permissions: [SHOWCASE_CONTRIBUTOR] }));
  if (namesake) engine.registerApp(manifest(NAMESAKE, 'sales', { permissions: [{ name: 'crm_sales_user', label: 'namesake', objects: {} }] }));
  if (pair) engine.registerApp(manifest(PAIR, 'crm_custom', { dependencies: { [CRM]: '^4.0.0' }, ...pair }));
  catalog = createSecurityCatalogReader({ registry: engine.registry as never, metadata: NO_METADATA });
  bindSecurityCatalogReader(engine, catalog);
  (engine as unknown as { find: unknown }).find = async () => [];
}

/** A stored row of the pair, registered as the save door's write-through registers it. */
const storeRow = (name: string, body: unknown, packageId = PAIR) =>
  registerStoredPositionExtension(engine.registry as never, body, packageId, name);

/** The sets a holder of `positions` is granted, each `name@package`, as the resolver grants them. */
async function granted(...positions: string[]): Promise<string[]> {
  const { addresses } = await readPositionGrantsInForce(ql(), positions);
  return [...new Set([...addresses.values()].flat().map((a) => `${a.name}@${a.packageId}`))];
}

/** Does a holder of `positions` edit `object`, by the bodies the catalog resolves for what it is granted? */
async function edits(object: string, ...positions: string[]): Promise<boolean> {
  const { addresses } = await readPositionGrantsInForce(ql(), positions);
  for (const address of [...addresses.values()].flat()) {
    const entry = await catalog.resolve('permission', address.name, address.packageId ? { packageId: address.packageId, holderOnly: true } : undefined);
    const objects = (entry?.definition.objects ?? {}) as Record<string, { allowEdit?: boolean }>;
    if (objects[object]?.allowEdit === true) return true;
  }
  return false;
}

describe('[ADR-0168 D3.2] acceptance 1 — S10: an added set grants, and the app\'s set is intact', () => {
  beforeEach(() => boot({
    positionExtensions: [{ extend: 'crm_sales_rep', basedOn: '4.0.0', addSets: [{ name: 'showcase_contributor', package: SHOWCASE }] }],
  }));

  it('a crm_sales_rep member edits Showcase tasks and keeps every crm_sales_user permission', async () => {
    expect(await granted('crm_sales_rep')).toEqual([`crm_sales_user@${CRM}`, `showcase_contributor@${SHOWCASE}`]);
    expect(await edits('showcase_task', 'crm_sales_rep')).toBe(true);
    expect(await edits('crm_account', 'crm_sales_rep')).toBe(true);
    // Control: a position the row does not adjust is the app's declaration.
    expect(await edits('showcase_task', 'crm_sales_manager')).toBe(false);
  });
});

describe('[ADR-0168 R6] acceptance 2 — difference D: the app\'s own set resolves to the app\'s package beside a namesake', () => {
  it('the catalog entry keeps the app\'s definition object, and crm_sales_user resolves from the CRM package', async () => {
    boot({ positionExtensions: [{ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: SHOWCASE }] }] });
    const read = await positionGrantedSetsByName(catalog, 'crm_sales_rep');
    expect(read?.entry.definition).toBe((engine.registry as unknown as { getArtifactItem: (t: string, n: string, p: string) => unknown })
      .getArtifactItem('position', 'crm_sales_rep', CRM));
    expect(await granted('crm_sales_rep')).toContain(`crm_sales_user@${CRM}`);
    expect(await granted('crm_sales_rep')).not.toContain(`crm_sales_user@${NAMESAKE}`);
  });
});

describe('[ADR-0168 D3.2] acceptance 3 — S12: removing the app\'s own set', () => {
  it('a crm_finance_approver member cannot edit accounts; one who also holds crm_sales_manager can', async () => {
    boot({ positionExtensions: [{ extend: 'crm_finance_approver', basedOn: '4.0.0', removeSets: ['crm_sales_user'] }] });
    expect(await granted('crm_finance_approver')).toEqual([]);
    expect(await edits('crm_account', 'crm_finance_approver')).toBe(false);
    expect(await edits('crm_account', 'crm_finance_approver', 'crm_sales_manager')).toBe(true);
  });
});

describe('[ADR-0168 D4 decision 2] acceptance 4 — S32: a set the app adds later arrives on the adjusted position', () => {
  it('the upgraded declaration shows on the adjusted position, the row unchanged', async () => {
    const row = { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: SHOWCASE }] };
    boot({ positionExtensions: [row] }, [
      { name: 'crm_sales_rep', permissionSets: ['crm_sales_user', 'crm_quote_user'] },
    ]);
    expect(await granted('crm_sales_rep')).toEqual([`crm_sales_user@${CRM}`, `crm_quote_user@${CRM}`, `showcase_contributor@${SHOWCASE}`]);
    expect(row).toEqual({ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: SHOWCASE }] });
  });
});

describe('[ADR-0168 D3] acceptance 5 — S14: deleting the row returns exactly the app\'s declaration', () => {
  it('a stored row registered, then deleted and resynced: the app\'s sets, in the app\'s order', async () => {
    boot();
    const before = await granted('crm_sales_rep');
    expect(storeRow('crm_sales_rep', { extend: 'crm_sales_rep', removeSets: ['crm_sales_user'], addSets: [{ name: 'showcase_contributor', package: SHOWCASE }] })).toBe(true);
    expect(await granted('crm_sales_rep')).toEqual([`showcase_contributor@${SHOWCASE}`]);
    // The delete door's heal: the store holds no active row of the name any more.
    await resyncStoredPositionExtensions(engine.registry as never, 'crm_sales_rep', { activeRows: async () => [], bodyOf: (r) => r });
    expect(await granted('crm_sales_rep')).toEqual(before);
    expect(before).toEqual([`crm_sales_user@${CRM}`]);
  });

  it('a re-save replaces the pair\'s prior row instead of stacking a second one', async () => {
    boot();
    storeRow('crm_sales_rep', { extend: 'crm_sales_rep', removeSets: ['crm_sales_user'] });
    storeRow('crm_sales_rep', { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: SHOWCASE }] });
    expect(await granted('crm_sales_rep')).toEqual([`crm_sales_user@${CRM}`, `showcase_contributor@${SHOWCASE}`]);
  });
});

describe('[ADR-0168 D4.7] an unreadable row of the pair', () => {
  it('distributes no set, the app\'s own included, and a row of another package is skipped', async () => {
    boot();
    storeRow('crm_sales_rep', { extend: 'crm_sales_rep', addSets: 'not-a-list' });
    expect(await granted('crm_sales_rep')).toEqual([]);
    storeRow('crm_sales_manager', { extend: 'crm_sales_manager', removeSets: ['crm_sales_user'] }, SHOWCASE);
    expect(await granted('crm_sales_manager')).toEqual([`crm_sales_user@${CRM}`]);
    const report = await collectCatalogReferences({ getObject: () => undefined, find: async () => [] }, { catalog });
    expect(report.positionExtensions).toEqual(expect.arrayContaining([
      expect.objectContaining({ position: 'crm_sales_rep', status: 'unreadable', packageId: PAIR }),
      expect.objectContaining({ position: 'crm_sales_manager', status: 'skipped', packageId: SHOWCASE }),
    ]));
  });
});

describe('[ADR-0168 D3.2] acceptance 8 — an added set whose package was uninstalled', () => {
  it('grants nothing, never another holder of the name, and the boot reference report names it', async () => {
    // `showcase_contributor` is held — by Showcase — but the row names a package that is gone.
    boot({ positionExtensions: [{ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: 'com.gone.app' }] }] });
    expect(await granted('crm_sales_rep')).toEqual([`crm_sales_user@${CRM}`]);
    const report = await collectCatalogReferences({ getObject: () => undefined, find: async () => [] }, { catalog });
    expect(report.positions).toEqual([expect.objectContaining({ position: 'crm_sales_rep', packageId: CRM, permissionSets: ['showcase_contributor'] })]);
  });
});

describe('[ADR-0168 M3, D4.7] scope 7 — the delegated-administration gate reads the EFFECTIVE sets', () => {
  const ORG = 'org_1';
  const SCOPE = {
    businessUnit: 'east', includeSubtree: true, manageAssignments: true,
    assignablePermissionSets: ['crm_sales_user'],
  };
  const DELEGATE = [{ name: 'east_admin', objects: {}, adminScope: SCOPE }];
  const gateOver = (sets: unknown[] = DELEGATE, assignments: unknown[] = []) => {
    const rows: Record<string, unknown[]> = {
      sys_business_unit: [
        { id: 'bu_hq', name: 'hq', parent_business_unit_id: null, organization_id: ORG },
        { id: 'bu_east', name: 'east', parent_business_unit_id: 'bu_hq', organization_id: ORG },
      ],
      sys_user_position: assignments, sys_user: [],
      // The assignee is a member of the delegate's unit: these pins judge the position.
      sys_business_unit_member: [{ id: 'm_1', business_unit_id: 'bu_east', user_id: 'u_east_1' }],
    };
    // Refuses what it does not implement: a combinator or an operator other than `$in`.
    const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`gate double: combinator ${k} not implemented`);
      if (v && typeof v === 'object') {
        if (!Array.isArray((v as any).$in) || Object.keys(v).length !== 1) throw new Error(`gate double: operator on ${k} not implemented`);
        return (v as any).$in.includes(row[k]);
      }
      return row[k] === v;
    });
    (engine as any).find = async (object: string, opts: any) => (rows[object] ?? []).filter((r) => matches(r, opts?.where));
    (engine as any).findOne = async (object: string, opts: any) => (rows[object] ?? []).filter((r) => matches(r, opts?.where))[0] ?? null;
    return new DelegatedAdminGate({ ql: engine as any, resolveSets: async () => sets as any });
  };
  const assign = (position: string) => gateOver().assert({
    object: 'sys_user_position',
    operation: 'insert',
    data: { user_id: 'u_east_1', position, business_unit_id: 'bu_east' },
    context: { principal: 'delegate', userId: 'u_delegate', organizationId: ORG },
  });

  it('S37 = A: an off-allowlist ADDED set takes the position out of reach — 403 DELEGATION_SCOPE_VIOLATION', async () => {
    // No namesake here: the delegate's allowlist names `crm_sales_user` with no package.
    boot({ positionExtensions: [{ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: SHOWCASE }] }] }, CRM_POSITIONS, false);
    await expect(assign('crm_sales_manager')).resolves.toBeUndefined();
    const err: any = await assign('crm_sales_rep').then(() => null, (e) => e);
    expect(err).toMatchObject({ code: 'DELEGATION_SCOPE_VIOLATION', statusCode: 403 });
    expect(String(err.message)).toMatch(/position 'crm_sales_rep' distributes permission set 'showcase_contributor', which is not in the scope's allowlist/);
  });

  it('assignment keeps working on an adjusted position whose added set is on the allowlist (control for S37)', async () => {
    boot({ positionExtensions: [{ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: SHOWCASE }] }] }, CRM_POSITIONS, false);
    SCOPE.assignablePermissionSets = ['crm_sales_user', 'showcase_contributor'];
    try {
      await expect(assign('crm_sales_rep')).resolves.toBeUndefined();
    } finally {
      SCOPE.assignablePermissionSets = ['crm_sales_user'];
    }
  });

  it('D4.7: an unreadable adjustment is not "nothing outside the allowlist" — the delegate\'s assignment is refused', async () => {
    boot(undefined, CRM_POSITIONS, false);
    storeRow('crm_sales_rep', { extend: 'crm_sales_rep', addSets: 'not-a-list' });
    const err: any = await assign('crm_sales_rep').then(() => null, (e) => e);
    expect(err).not.toBeNull();
    expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(String(err.message)).toContain("position_extension 'crm_sales_rep'");
    // Control: the same position with no row is in reach.
    boot(undefined, CRM_POSITIONS, false);
    await expect(assign('crm_sales_rep')).resolves.toBeUndefined();
  });

  it.each(['organization_admin', 'organization_admin_no_bypass'])(
    'D4.7: an organization administrator (%s) assigns, removes and is offered only a position whose adjustment can be read',
    async (name) => {
      const context = { userId: 'u_org_admin', organizationId: ORG };
      const row = { id: 'up_1', user_id: 'u_east_1', position: 'crm_sales_rep', organization_id: ORG };
      const gate = () => gateOver([{ name, objects: { '*': { allowRead: true } } }], [row]);
      const insert = () => gate().assert({
        object: 'sys_user_position', operation: 'insert', data: { user_id: 'u_east_1', position: 'crm_sales_rep' }, context,
      });
      const remove = () => gate().assert({
        object: 'sys_user_position', operation: 'delete', options: { where: { id: 'up_1' } }, context,
      });
      const outcome = (write: Promise<void>) => write.then(() => 'admitted', (e: any) => [e.status, e.code, String(e.message).includes("position_extension 'crm_sales_rep'")]);
      const answers = async () => ({
        insert: await outcome(insert()),
        remove: await outcome(remove()),
        offered: (await gate().describeDelegableScope([{ name, objects: {} }] as any, context)).assignablePositions.sort(),
      });

      boot(undefined, CRM_POSITIONS, false);
      storeRow('crm_sales_rep', { extend: 'crm_sales_rep', addSets: 'not-a-list' });
      const refused = [503, 'SERVICE_UNAVAILABLE', true];
      expect(await answers()).toEqual({ insert: refused, remove: refused, offered: ['crm_finance_approver', 'crm_sales_manager'] });

      // Control: the same position with no row is inside the organization boundary.
      boot(undefined, CRM_POSITIONS, false);
      expect(await answers()).toEqual({
        insert: 'admitted', remove: 'admitted', offered: ['crm_finance_approver', 'crm_sales_manager', 'crm_sales_rep'],
      });
    },
  );
});

describe('[ADR-0168 D3.2, S44] scope 6 — a position_extension row is not a security catalog overlay', () => {
  it('the cold boot\'s environment-holder check names no conflict for the pair\'s row; a bare position row is one (control)', () => {
    boot();
    storeRow('crm_sales_rep', { extend: 'crm_sales_rep', removeSets: ['crm_sales_user'] });
    const conflicts = () => (engine.registry as unknown as { environmentHeldSecurityCatalogConflicts: () => unknown[] })
      .environmentHeldSecurityCatalogConflicts();
    expect(conflicts()).toEqual([]);
    (engine.registry as unknown as { registerItem: (t: string, i: unknown, k: string) => void })
      .registerItem('position', { name: 'crm_sales_rep', permissionSets: [] }, 'name');
    expect(conflicts()).toEqual([expect.objectContaining({ catalogType: 'position', name: 'crm_sales_rep' })]);
  });

  it('the packaged-permission-set overlay reading lists no position_extension row; a permission row is listed (control)', async () => {
    boot();
    const rows = [
      { id: 'r1', type: 'position_extension', name: 'crm_sales_user', state: 'active', package_id: PAIR },
      { id: 'r2', type: 'permission', name: 'crm_sales_user', state: 'active', package_id: null },
    ];
    const find = async (_object: string, opts: { where?: { type?: string } }) => rows.filter((r) => r.type === opts?.where?.type);
    const reading = await detectPackagedPermissionSetOverlays({ registry: engine.registry, find });
    expect(reading.findings.map((f) => f.overlayIds)).toEqual([['r2']]);
  });
});

describe('[ADR-0090 D10] an added agent ceiling set reaches no person', () => {
  it('a sys_user_position write naming a position whose pair adds an agent ceiling set is refused; its sibling is not', async () => {
    boot({ positionExtensions: [{ extend: 'crm_sales_rep', addSets: [{ name: 'mcp_agent_data_read' }] }] }, CRM_POSITIONS, false);
    const hooks: Array<{ event: string; fn: (ctx: unknown) => Promise<void> | void; object?: string }> = [];
    const hookHost = { registerHook: (event: string, fn: any, opts: { object?: string }) => hooks.push({ event, fn, object: opts?.object }) };
    bindSecurityCatalogReader(hookHost, catalog);
    expect(registerAgentCeilingGrantRefusal(hookHost as never)).toBe(true);
    const insert = hooks.find((h) => h.event === 'beforeInsert' && h.object === 'sys_user_position')!;
    const write = (position: string) => insert.fn({ object: 'sys_user_position', input: { data: { position } }, session: {} });
    const err = await (async () => write('crm_sales_rep'))().then(() => null, (e: unknown) => e);
    expect(err).not.toBeNull();
    // The envelope an HTTP door answers this throw with (ADR-0112): 400 VALIDATION_FAILED at `position`, naming the added set.
    const env = resolveThrownHttpError(err);
    expect([env.status, env.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect((env.details?.fields ?? []) as unknown[]).toEqual([expect.objectContaining({
      field: 'position', code: 'invalid_value', value: 'crm_sales_rep',
      constraint: { principalKind: 'agent', permissionSet: 'mcp_agent_data_read' },
    })]);
    await expect(write('crm_sales_manager')).resolves.toBeUndefined();
  });
});
