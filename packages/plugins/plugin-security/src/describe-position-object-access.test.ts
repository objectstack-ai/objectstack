// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41279, #41282 ruling ①] `ISecurityService.describePositionObjectAccess` —
 * what a holder of one position alone is granted, per object.
 *
 * The pins are AGREEMENTS, never a second reading of a rule:
 *
 *  - the sets are `describePositionGrants`' list for the same position, and
 *    with `includeEveryone` the everyone anchor's and the member baseline;
 *  - every verb on three objects (a plain one, a private one under a plain
 *    wildcard, a private one under a super-user wildcard) equals the
 *    permission evaluator's verdict over the sets the REQUEST PATH resolves
 *    for a holder of that position alone (`resolvePermissionSetsForContext`)
 *    — the verdict `explain` reports, and the one the middleware enforces;
 *  - the record depth is the widest a set declares (`org` on a bypass), and
 *    `null` where none declares one;
 *  - `grantedBy` names each set that grants on its own.
 */

import { describe, it, expect, vi } from 'vitest';
import { SecurityPlugin } from './security-plugin.js';
import type { PermissionSet } from '@objectstack/spec/security';
import type { ISecurityService, PositionObjectAccess } from '@objectstack/spec/contracts';

const ORG = 'org_a';

function set(
  name: string,
  objects: Record<string, unknown> = {},
  extra: { fields?: Record<string, unknown>; systemPermissions?: string[] } = {},
): PermissionSet {
  return {
    name, label: name, objects, fields: extra.fields ?? {}, systemPermissions: extra.systemPermissions ?? [], tabPermissions: {},
  } as any;
}

const SETS: PermissionSet[] = [
  // The member baseline: reads notes only.
  set('member_default', { note: { allowRead: true }, memo: { allowRead: true, writeScope: 'unit' } }),
  // Bound to everyone: reads accounts, own records, and states a write depth there with no write; edits memos.
  set('everyone_reader', { account: { allowRead: true, readScope: 'own', writeScope: 'org' }, memo: { allowRead: true, allowEdit: true } }),
  // Reads and states a write depth, grants no write.
  set('memo_claim', { memo: { allowRead: true, readScope: 'unit', writeScope: 'org' } }),
  set('memo_edit', { memo: { allowRead: true, allowEdit: true } }),
  set('crm_sales_user', {
    account: { allowRead: true, allowCreate: true, allowEdit: true, readScope: 'unit', writeScope: 'own' },
    opportunity: { allowRead: true, allowEdit: true, allowExport: true },
  }, {
    // [#41447] A hidden field and a read-only one.
    fields: { 'opportunity.cost': { readable: false, editable: false }, 'opportunity.discount': { readable: true, editable: false } },
    systemPermissions: ['approve_discount'],
  }),
  // A plain wildcard: covers every PUBLIC object it does not name, never a private one.
  set('wide_reader', { '*': { allowRead: true } }),
  // A super-user wildcard: covers private objects too.
  set('auditor', { '*': { viewAllRecords: true } }),
  set('forecasting', { forecast: { allowRead: true, allowEdit: true, allowDelete: true } }, {
    // [#41447] Opens the field crm_sales_user locks: the merge is most permissive.
    fields: { 'opportunity.discount': { readable: true, editable: true } },
    systemPermissions: ['approve_discount', 'view_forecast'],
  }),
];

const POSITIONS = [
  { name: 'everyone', permissionSets: ['everyone_reader'] },
  { name: 'sales_rep', permissionSets: ['crm_sales_user', 'wide_reader'] },
  { name: 'sales_manager', permissionSets: ['crm_sales_user', 'forecasting', 'auditor'] },
  { name: 'switched_off', permissionSets: ['forecasting'] },
  { name: 'memo_claimant', permissionSets: ['memo_claim'] },
  { name: 'memo_owner', permissionSets: ['memo_claim', 'memo_edit'] },
];

/** The registered objects: `forecast` is private (`access.default: 'private'`). */
const OBJECTS = [
  { name: 'account', fields: {} },
  {
    name: 'opportunity',
    fields: {
      // [#41447] Gated by a capability only `forecasting` grants; no rule.
      margin: { requiredPermissions: ['view_forecast'] },
      // A masking rule with no gate: served masked to every holder.
      phone: { maskingRule: 'phone' },
      // A masking rule gated on a capability no set grants: served masked, not hidden.
      tax_id: { maskingRule: 'id_card', requiredPermissions: ['view_pii'] },
      // A masking rule on a field `crm_sales_user` explicitly denies: stays hidden.
      cost: { maskingRule: 'bank_account' },
      // Computed fields reading a hidden and a masked field on the same record: withheld.
      cost_ratio: { type: 'formula', returnType: 'number', expression: { dialect: 'cel', source: 'record.cost * 1.0' } },
      phone_copy: { type: 'formula', returnType: 'text', expression: { dialect: 'cel', source: 'record.phone' } },
    },
  },
  { name: 'note', fields: {} },
  { name: 'memo', fields: {} },
  { name: 'forecast', fields: {}, access: { default: 'private' } },
];

const TABLES: Record<string, Array<Record<string, unknown>>> = {
  sys_member: [{ user_id: 'u1', organization_id: ORG, role: 'member' }],
  sys_user_position: [{ user_id: 'u1', organization_id: ORG, position: 'sales_rep' }],
  sys_user_permission_set: [],
  sys_metadata_activation: [
    { metadata_type: 'position', name: 'switched_off', package_id: null, active: false },
  ],
};

function matches(row: Record<string, unknown>, where: Record<string, any> | undefined): boolean {
  for (const [key, cond] of Object.entries(where ?? {})) {
    if (key.startsWith('$')) throw new Error(`describe-position-object-access double: unsupported combinator ${key}`);
    if (cond && typeof cond === 'object' && Array.isArray(cond.$in)) {
      if (!cond.$in.includes(row[key])) return false;
    } else if (row[key] !== cond) return false;
  }
  return true;
}

async function boot() {
  const definitions = (type: string) =>
    type === 'position' ? POSITIONS : type === 'permission' ? SETS.map((s) => ({ ...s })) : [];
  const ql: any = {
    registerMiddleware: () => {},
    getSchema: (name: string) => OBJECTS.find((o) => o.name === name) ?? null,
    registry: {
      getItem: (type: string, name: string) => definitions(type).find((d: any) => d.name === name),
      listItems: (type: string) => definitions(type),
      isPackageDisabled: () => false,
      getObject: (name: string) => (name in TABLES ? { name } : OBJECTS.find((o) => o.name === name)),
      getAllObjects: () => OBJECTS,
    },
    find: async (object: string, query: any) =>
      (TABLES[object] ?? []).filter((r) => matches(r, query?.where)).slice(0, query?.limit ?? Infinity),
  };
  const metadata: any = { get: async () => null, list: async () => SETS };
  const services: Record<string, any> = { manifest: { register: vi.fn() }, objectql: ql, metadata };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' } as any);
  await plugin.init(ctx);
  await plugin.start(ctx);
  const svc = ctx.registerService.mock.calls.find((c: any[]) => c[0] === 'security')?.[1] as ISecurityService;
  return { svc, plugin };
}

const ADMIN = { isSystem: true, tenantId: ORG } as any;
const entry = (out: PositionObjectAccess, object: string) => out.objects.find((o) => o.object === object);

/** The verdicts enforcement gives a holder whose request carries exactly `permissions`. */
async function enforced(plugin: any, svc: ISecurityService, positions: string[], permissions: string[], object: string) {
  const context = { userId: 'u_probe', tenantId: ORG, positions, permissions };
  const sets = await svc.resolvePermissionSetsForContext!(context as any);
  const { isPrivate } = await plugin.getObjectSecurityMeta(object);
  const ev = plugin.permissionEvaluator;
  return {
    allowRead: ev.checkObjectPermission('find', object, sets, { isPrivate }),
    allowCreate: ev.checkObjectPermission('insert', object, sets, { isPrivate }),
    allowEdit: ev.checkObjectPermission('update', object, sets, { isPrivate }),
    allowDelete: ev.checkObjectPermission('delete', object, sets, { isPrivate }),
    allowExport: ev.checkObjectPermission('export', object, sets, { isPrivate }),
  };
}

const verbs = (e: ReturnType<typeof entry>) => ({
  allowRead: e?.allowRead ?? false,
  allowCreate: e?.allowCreate ?? false,
  allowEdit: e?.allowEdit ?? false,
  allowDelete: e?.allowDelete ?? false,
  allowExport: e?.allowExport ?? false,
});

describe('[#41279] describePositionObjectAccess — what one position grants, per object', () => {
  it('is computed from the sets describePositionGrants lists for the position', async () => {
    const { svc } = await boot();
    for (const position of ['sales_rep', 'sales_manager', 'switched_off', 'nobody']) {
      const [grants] = await svc.describePositionGrants!([position], ADMIN);
      const out = await svc.describePositionObjectAccess!(position, {}, ADMIN);
      expect(out.position).toBe(position);
      expect(out.includesEveryone).toBe(false);
      expect(out.permissionSets.map((s) => s.name)).toEqual(grants.permissionSets.map((s) => s.name));
      expect(out.permissionSets.every((s) => s.via === 'position')).toBe(true);
    }
  });

  it('agrees with enforcement for a holder of that position alone, on three objects', async () => {
    const { svc, plugin } = await boot();
    for (const position of ['sales_rep', 'sales_manager']) {
      const out = await svc.describePositionObjectAccess!(position, { includeEveryone: true }, ADMIN);
      const permissions = out.permissionSets.filter((s) => s.via !== 'baseline').map((s) => s.name);
      for (const object of ['account', 'opportunity', 'forecast']) {
        expect(verbs(entry(out, object)), `${position} · ${object}`).toEqual(
          await enforced(plugin, svc, [position, 'everyone'], permissions, object),
        );
      }
    }
  });

  it('a plain wildcard does not reach a private object; a super-user one does', async () => {
    const { svc } = await boot();
    const rep = await svc.describePositionObjectAccess!('sales_rep', {}, ADMIN);
    // `wide_reader`'s plain `*` covers the public `note`, never the private `forecast`.
    expect(entry(rep, 'note')).toMatchObject({ allowRead: true, grantedBy: ['wide_reader'] });
    expect(entry(rep, 'forecast')).toBeUndefined();
    const mgr = await svc.describePositionObjectAccess!('sales_manager', {}, ADMIN);
    expect(entry(mgr, 'forecast')).toMatchObject({
      allowRead: true, allowEdit: true, allowDelete: true, readScope: 'org',
    });
    expect(entry(mgr, 'forecast')?.grantedBy).toEqual(['auditor', 'forecasting']);
  });

  it('reads the declared record depth, widest wins, and none where no set declares one', async () => {
    const { svc } = await boot();
    const rep = await svc.describePositionObjectAccess!('sales_rep', {}, ADMIN);
    expect(entry(rep, 'account')).toMatchObject({ readScope: 'unit', writeScope: 'own', grantedBy: ['crm_sales_user', 'wide_reader'] });
    // Readable and editable, no depth declared: the object's default decides.
    expect(entry(rep, 'opportunity')).toMatchObject({ allowEdit: true, allowExport: true, readScope: null, writeScope: null });
    // No edit or delete: no write depth at all.
    expect(entry(rep, 'note')).toMatchObject({ writeScope: null });
  });

  it('a write depth counts beside a write the position itself or the everyone anchor grants (`record-depth.ts`)', async () => {
    const { svc } = await boot();
    const claimant = await svc.describePositionObjectAccess!('memo_claimant', { includeEveryone: true }, ADMIN);
    expect(entry(claimant, 'memo')).toMatchObject({ allowEdit: true, readScope: 'unit', writeScope: 'org' });
    // The anchor's own write grant stands beside the member baseline's depth.
    expect(entry(await svc.describePositionObjectAccess!('everyone', {}, ADMIN), 'memo')).toMatchObject({ allowEdit: true, writeScope: 'unit' });
    // The position's write grant does not stand beside the anchor's depth.
    expect(entry(await svc.describePositionObjectAccess!('sales_rep', { includeEveryone: true }, ADMIN), 'account')).toMatchObject({ allowEdit: true, writeScope: 'own' });
    const owner = await svc.describePositionObjectAccess!('memo_owner', {}, ADMIN);
    expect(entry(owner, 'memo')).toMatchObject({ allowEdit: true, readScope: 'unit', writeScope: 'org' });
  });

  it('includeEveryone adds the everyone anchor and the member baseline, each with its origin', async () => {
    const { svc } = await boot();
    const out = await svc.describePositionObjectAccess!('switched_off', { includeEveryone: true }, ADMIN);
    expect(out.includesEveryone).toBe(true);
    expect(out.permissionSets).toEqual([
      { name: 'everyone_reader', via: 'everyone' },
      { name: 'member_default', via: 'baseline' },
    ]);
    expect(out.objects.map((o) => o.object)).toEqual(['account', 'memo', 'note']);
    // The anchor itself is never widened, and always carries the member baseline.
    for (const includeEveryone of [true, false]) {
      const anchor = await svc.describePositionObjectAccess!('everyone', { includeEveryone }, ADMIN);
      expect(anchor.includesEveryone).toBe(false);
      expect(anchor.permissionSets).toEqual([
        { name: 'everyone_reader', via: 'position' },
        { name: 'member_default', via: 'baseline' },
      ]);
    }
  });

  it('a switched-off position, and a name that names no position, describe no access', async () => {
    const { svc } = await boot();
    for (const position of ['switched_off', 'nobody', '']) {
      const out = await svc.describePositionObjectAccess!(position, {}, ADMIN);
      expect(out.permissionSets).toEqual([]);
      expect(out.objects).toEqual([]);
      expect(out.capabilities).toEqual([]);
    }
  });

  it('a name with a NUL character describes no access, and is not asked of the database (#46607)', async () => {
    const { svc, plugin } = await boot();
    const ql = (plugin as any).ql;
    const find = ql.find.bind(ql);
    ql.find = async (object: string, query: unknown, ...rest: unknown[]) => {
      if (JSON.stringify(query ?? {}).includes('\\u0000')) throw new Error('refused: NUL character');
      return find(object, query, ...rest);
    };
    const out = await svc.describePositionObjectAccess!('sales\u0000rep', {}, ADMIN);
    expect([out.permissionSets, out.objects, out.capabilities]).toEqual([[], [], []]);
  });

  it('throws when a read fails, never describing no access', async () => {
    const { svc, plugin } = await boot();
    (plugin as any).ql.find = async () => { throw new Error('store down'); };
    await expect(svc.describePositionObjectAccess!('sales_rep', {}, ADMIN)).rejects.toThrow();
  });

  it('admits only a system caller or a studio.access holder; setup.access alone is refused 403 before anything is read', async () => {
    const { svc, plugin } = await boot();
    // Every read the member could make ahead of the gate: the store, the
    // object registry, the metadata service and the per-context catalog loader.
    const reads = vi.fn();
    const watch = (target: any, label: string) => {
      // Own and inherited methods alike: a double with prototype methods is watched too.
      const keys = new Set<string>();
      for (let o = target; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
        for (const key of Object.getOwnPropertyNames(o)) if (key !== 'constructor') keys.add(key);
      }
      for (const key of keys) {
        const fn = target[key];
        if (typeof fn !== 'function') continue;
        target[key] = (...a: any[]) => { reads(label, key); return fn.apply(target, a); };
      }
    };
    watch((plugin as any).ql, 'ql');
    watch((plugin as any).ql.registry, 'registry');
    watch((plugin as any).metadata, 'metadata');
    const loader = (plugin as any).dbLoaderForContext;
    (plugin as any).dbLoaderForContext = (...a: any[]) => { reads('loader'); return loader.apply(plugin, a); };
    const refused = [
      undefined,
      { tenantId: ORG },
      { userId: 'u_member', tenantId: ORG, systemPermissions: [] },
      { userId: 'u_org_admin', tenantId: ORG, systemPermissions: ['setup.access', 'manage_users'] },
    ];
    for (const caller of refused) {
      await expect(svc.describePositionObjectAccess!('sales_rep', {}, caller as any))
        .rejects.toMatchObject({ code: 'PERMISSION_DENIED', statusCode: 403 });
    }
    expect(reads).not.toHaveBeenCalled();

    const admitted = { userId: 'u_access_admin', tenantId: ORG, systemPermissions: ['studio.access'] } as any;
    expect(await svc.describePositionObjectAccess!('sales_rep', {}, admitted))
      .toEqual(await svc.describePositionObjectAccess!('sales_rep', {}, ADMIN));
  });
});

/**
 * Explain's field layer (`fls`) for `context` on `object`, as per-field read
 * states and edit channels: the hidden and partially-masked lists its report
 * names, and the edit channel each field entry carries.
 */
async function explainFieldReads(svc: ISecurityService, object: string, context: Record<string, unknown>) {
  const decision: any = await svc.explain({ object, operation: 'read' } as any, context as any);
  const fls = decision.layers.find((l: any) => l.layer === 'fls');
  const listed = (pattern: RegExp): string[] => {
    const m = pattern.exec(fls.detail);
    return m ? [...m[1].matchAll(/(\w+)(?: \([^)]*\))?/g)].map((x) => x[1]) : [];
  };
  const hidden = new Set(listed(/masked from responses: \[([^\]]*)\]/));
  const masked = new Set(listed(/value replaced: \[([^\]]*)\]/));
  const out = new Map<string, { read: string; editable: boolean }>();
  for (const entry of fls.fieldChannels as Array<{ field: string; read?: unknown; edit?: unknown }>) {
    const read = hidden.has(entry.field) ? 'hidden' : masked.has(entry.field) ? 'masked' : 'readable';
    // The report's read channel is absent exactly when the field is hidden or masked.
    expect(entry.read === undefined, `${object}.${entry.field} read channel`).toBe(read !== 'readable');
    out.set(entry.field, { read, editable: entry.edit !== undefined });
  }
  for (const field of [...hidden, ...masked]) if (!out.has(field)) out.set(field, { read: hidden.has(field) ? 'hidden' : 'masked', editable: false });
  return out;
}

describe('[#41447] describePositionObjectAccess — field reads and capabilities', () => {
  it('each field\'s read state and edit agree with explain\'s field layer for a probe holding exactly the position\'s sets', async () => {
    const { svc } = await boot();
    for (const position of ['sales_rep', 'sales_manager']) {
      const out = await svc.describePositionObjectAccess!(position, {}, ADMIN);
      const permissions = out.permissionSets.map((s) => s.name);
      const probe = { userId: 'u_probe', tenantId: ORG, positions: [position], permissions };
      for (const e of out.objects) {
        const explained = await explainFieldReads(svc, e.object, probe);
        const listed = new Map(e.fields.map((f) => [f.field, { read: f.read, editable: f.editable }]));
        for (const [field, state] of listed) {
          expect(state, `${position} · ${e.object}.${field}`).toEqual(explained.get(field) ?? { read: 'readable', editable: true });
        }
        // A field the answer leaves out is one explain serves whole and leaves writable.
        for (const [field, state] of explained) {
          if (!listed.has(field)) expect(state, `${position} · ${e.object}.${field} (not listed)`).toEqual({ read: 'readable', editable: true });
        }
      }
    }
  });

  it('reads hidden, masked, read-only, capability-gated and withheld computed fields, merged most permissively across the sets', async () => {
    const { svc } = await boot();
    const rep = await svc.describePositionObjectAccess!('sales_rep', {}, ADMIN);
    expect(entry(rep, 'opportunity')?.fields).toEqual([
      // A rule never softens an explicit deny.
      { field: 'cost', read: 'hidden', editable: false },
      // Computed from the hidden `cost`.
      { field: 'cost_ratio', read: 'hidden', editable: false },
      { field: 'discount', read: 'readable', editable: false },
      // No set grants `view_forecast` and no rule softens it: withheld.
      { field: 'margin', read: 'hidden', editable: false },
      // No gate: masked for every holder, though no set names the field.
      { field: 'phone', read: 'masked', editable: true },
      // Computed from the masked `phone`.
      { field: 'phone_copy', read: 'hidden', editable: false },
      // The unmask gate is unmet: served masked, and the gate locks the write.
      { field: 'tax_id', read: 'masked', editable: false },
    ]);
    // An object with no field rule and no set naming a field follows its object grant.
    expect(entry(rep, 'account')?.fields).toEqual([]);
    const mgr = await svc.describePositionObjectAccess!('sales_manager', {}, ADMIN);
    expect(entry(mgr, 'opportunity')?.fields).toEqual([
      { field: 'cost', read: 'hidden', editable: false },
      { field: 'cost_ratio', read: 'hidden', editable: false },
      { field: 'discount', read: 'readable', editable: true },
      { field: 'phone', read: 'masked', editable: true },
      { field: 'phone_copy', read: 'hidden', editable: false },
      { field: 'tax_id', read: 'masked', editable: false },
    ]);
  });

  it('the capabilities are the evaluator\'s union, each with the sets that carry it', async () => {
    const { svc, plugin: booted } = await boot();
    const plugin = booted as any;
    const rep = await svc.describePositionObjectAccess!('sales_rep', {}, ADMIN);
    expect(rep.capabilities).toEqual([{ name: 'approve_discount', grantedBy: ['crm_sales_user'] }]);
    const mgr = await svc.describePositionObjectAccess!('sales_manager', {}, ADMIN);
    expect(mgr.capabilities).toEqual([
      { name: 'approve_discount', grantedBy: ['crm_sales_user', 'forecasting'] },
      { name: 'view_forecast', grantedBy: ['forecasting'] },
    ]);
    const sets = await svc.resolvePermissionSetsForContext!(
      { userId: 'u_probe', tenantId: ORG, positions: ['sales_manager'], permissions: mgr.permissionSets.map((s) => s.name) } as any,
    );
    expect(new Set(mgr.capabilities.map((c) => c.name))).toEqual(plugin.permissionEvaluator.getSystemPermissions(sets));
  });
});
