// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42596] The `rls` layer names the held sets whose own row rules narrow a
 * read, so Setup's "check a person's access" can say whose rule hides the
 * rows instead of the object's default visibility.
 *
 * The collector here is the RLS compiler's own applicability filter over the
 * held sets' authored policies, which is what `collectRLSPolicies` hands the
 * engine for a set-authored rule.
 */

import { describe, it, expect, vi } from 'vitest';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ExplainDecisionSchema, PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { PermissionEvaluator } from './permission-evaluator';
import { explainAccess, type ExplainEngineDeps } from './explain-engine';
import { RLSCompiler } from './rls-compiler';
import { rowRuleSetNames } from './explain-row-rule-sets';
import type { RowRuleCollector } from './explain-row-rule-sets';
import type { SuperuserSkipPosture } from './superuser-row-rule-skip';
import { SecurityPlugin } from './security-plugin';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const OBJ = 'showcase_task';
const SCHEMA = { name: OBJ, sharingModel: 'public_read_write' };

/** The issue's set: it grants the object and narrows its reads to the caller's own tasks. */
const CONTRIBUTOR = PermissionSetSchema.parse({
  name: 'showcase_contributor',
  objects: { [OBJ]: { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true } },
  rowLevelSecurity: [
    { name: 'task_own_rows', object: OBJ, operation: 'select', using: 'assignee == current_user.email', enabled: true },
  ],
});
/** Held beside it, granting the object with no row rule of its own. */
const MEMBER = PermissionSetSchema.parse({ name: 'member_default', objects: { [OBJ]: { allowRead: true } } });
/** Its row rule is switched off, so it narrows nothing. */
const SWITCHED_OFF = PermissionSetSchema.parse({
  name: 'archived_rules',
  objects: {},
  rowLevelSecurity: [{ name: 'old_rule', object: OBJ, operation: 'select', using: 'owner_id == current_user.id', enabled: false }],
});
const ADMIN = PermissionSetSchema.parse({
  name: 'org_admin',
  objects: { '*': { allowRead: true, allowEdit: true, viewAllRecords: true, modifyAllRecords: true } },
});

const compiler = new RLSCompiler();
const collector: RowRuleCollector = (sets, object, op, context) =>
  compiler.getApplicablePolicies(object, op, sets.flatMap((s) => s.rowLevelSecurity ?? []), context?.positions ?? []);

/** The three postures on which the doors skip row rules for a superuser (ADR-0066 ①). */
const SKIPPING_POSTURES: SuperuserSkipPosture[] = [
  { isPrivate: true },
  { isPrivate: false, tenancyDisabled: true },
  { isPrivate: false, isBetterAuthManaged: true },
];
const metaOf = (posture: SuperuserSkipPosture): ExplainEngineDeps['getObjectSecurityMeta'] => async () => ({
  ...posture,
  requiredPermissions: { all: [], read: [], create: [], update: [], delete: [] },
  fieldRequiredPermissions: {},
});

const CTX = { userId: 'u1', positions: ['contributor'], permissions: [] };

function deps(sets: PermissionSet[], over: Partial<ExplainEngineDeps> = {}): ExplainEngineDeps {
  return {
    ql: { getSchema: () => SCHEMA } as any,
    resolveSets: async () => sets,
    evaluator: new PermissionEvaluator(),
    getObjectSecurityMeta: async () => ({
      isPrivate: false,
      requiredPermissions: { all: [], read: [], create: [], update: [], delete: [] },
      fieldRequiredPermissions: {},
    }),
    requiredCaps: () => [],
    // The door's composed filter: the tenant wall AND the contributor's own-rows rule.
    computeRlsFilter: async () => ({ $and: [{ organization_id: 'o1' }, { assignee: 'm@example.com' }] }),
    getFieldMask: () => ({}),
    getPartialMaskRules: async () => ({}),
    baselinePermissionSets: ['member_default'],
    tenancyPosture: 'single',
    collectRowRules: collector,
    ...over,
  };
}

async function rlsOf(d: ExplainEngineDeps, operation: 'read' | 'export' | 'update' = 'read') {
  const decision = await explainAccess(d, { object: OBJ, operation, context: CTX });
  ExplainDecisionSchema.parse(decision);
  return decision.layers.find((l) => l.layer === 'rls')!;
}

describe('[#42596] the rls layer names the sets whose row rules narrow the read', () => {
  it('names the set whose row rule narrows an object-level read, and no set without one', async () => {
    const rls = await rlsOf(deps([MEMBER, CONTRIBUTOR, SWITCHED_OFF]));
    expect(rls.verdict).toBe('narrows');
    expect(rls.contributors).toEqual([expect.objectContaining({ kind: 'permission_set', name: 'showcase_contributor' })]);
  });

  it('an rls contributor carries no `source`, even where the object_crud one does', async () => {
    // The contract carries `source` on the object_crud and vama_bypass layers
    // only. A baseline set is a channel the engine always establishes.
    const d = deps([CONTRIBUTOR], { baselinePermissionSets: ['showcase_contributor'] });
    const decision = await explainAccess(d, { object: OBJ, operation: 'read', context: CTX });
    const crud = decision.layers.find((l) => l.layer === 'object_crud')!;
    expect(crud.contributors).toEqual([expect.objectContaining({ name: 'showcase_contributor', source: { kind: 'baseline' } })]);
    const rls = decision.layers.find((l) => l.layer === 'rls')!;
    expect(rls.contributors).toEqual([{ kind: 'permission_set', name: 'showcase_contributor', via: expect.any(String) }]);
  });

  it('a set held through a position: the object_crud contributor has its source, the rls one has exactly kind, name and via', async () => {
    const ql = bindTestSecurityCatalog({ getSchema: () => SCHEMA }, {
      positions: [{ name: 'contributor', permissionSets: ['showcase_contributor'] }],
      permissions: [CONTRIBUTOR],
    });
    const context = { ...CTX, permissions: ['showcase_contributor'], directPermissions: [] };
    const decision = await explainAccess(deps([CONTRIBUTOR], { ql: ql as any }), { object: OBJ, operation: 'read', context });
    const crud = decision.layers.find((l) => l.layer === 'object_crud')!;
    expect(crud.contributors?.[0]?.source).toEqual({ kind: 'position', position: 'contributor' });
    const rls = decision.layers.find((l) => l.layer === 'rls')!;
    expect(rls.contributors).toHaveLength(1);
    expect(Object.keys(rls.contributors![0]!).sort()).toEqual(['kind', 'name', 'via']);
    expect(rls.contributors![0]).toMatchObject({ kind: 'permission_set', name: 'showcase_contributor' });
  });

  it('an export reads the same rows, so it names the same set', async () => {
    const rls = await rlsOf(deps([MEMBER, CONTRIBUTOR]), 'export');
    expect((rls.contributors ?? []).map((c) => c.name)).toEqual(['showcase_contributor']);
  });

  it('a narrowing no held set authored (the tenant wall alone) names none', async () => {
    const rls = await rlsOf(deps([MEMBER], { computeRlsFilter: async () => ({ organization_id: 'o1' }) }));
    expect(rls.verdict).toBe('narrows');
    expect(rls.contributors).toEqual([]);
  });

  it('a View All bypass names none: the rule does not narrow that caller', async () => {
    // True only on an object whose posture lets the read door skip the rules.
    for (const posture of SKIPPING_POSTURES) {
      for (const operation of ['read', 'export'] as const) {
        const rls = await rlsOf(deps([ADMIN, CONTRIBUTOR], { getObjectSecurityMeta: metaOf(posture) }), operation);
        expect(rls.verdict, JSON.stringify(posture)).toBe('narrows');
        expect(rls.contributors, `${operation} ${JSON.stringify(posture)}`).toEqual([]);
      }
    }
  });

  it('[#44927] on every other object the rule stays beside View All, so its set is named', async () => {
    for (const operation of ['read', 'export'] as const) {
      const decision = await explainAccess(deps([ADMIN, CONTRIBUTOR]), { object: OBJ, operation, context: CTX });
      ExplainDecisionSchema.parse(decision);
      expect(decision.layers.find((l) => l.layer === 'vama_bypass')!.verdict).toBe('widens');
      const rls = decision.layers.find((l) => l.layer === 'rls')!;
      expect(rls.verdict).toBe('narrows');
      expect(rls.contributors).toEqual([{ kind: 'permission_set', name: 'showcase_contributor', via: expect.any(String) }]);
    }
  });

  it('[#44927] a posture that permits the skip names the set of a caller without View All', async () => {
    const rls = await rlsOf(deps([MEMBER, CONTRIBUTOR], { getObjectSecurityMeta: metaOf({ isPrivate: true }) }));
    expect((rls.contributors ?? []).map((c) => c.name)).toEqual(['showcase_contributor']);
  });

  it('[#44927] a write question still names none beside Modify All', async () => {
    const rls = await rlsOf(deps([ADMIN, CONTRIBUTOR]), 'update');
    expect(rls.contributors).toEqual([]);
  });

  it('a write question names none: its row scope is not the raw collection', async () => {
    const rls = await rlsOf(deps([MEMBER, CONTRIBUTOR]), 'update');
    expect(rls.contributors).toEqual([]);
  });

  it('a collection that throws names none and leaves the verdict to the filter', async () => {
    const rls = await rlsOf(deps([CONTRIBUTOR], { collectRowRules: () => { throw new Error('boom'); } }));
    expect(rls.verdict).toBe('narrows');
    expect(rls.contributors).toEqual([]);
  });

  it('an engine without the collector stays as it was: no contributors', async () => {
    const rls = await rlsOf(deps([CONTRIBUTOR], { collectRowRules: undefined }));
    expect(rls.contributors).toEqual([]);
  });
});

describe('[#42596] rowRuleSetNames', () => {
  it('credits a policy to the set that authored that very policy object, each set once, in held order', () => {
    const [rule] = CONTRIBUTOR.rowLevelSecurity!;
    const lookalike = { ...rule };
    const twin = PermissionSetSchema.parse({ name: 'twin', objects: {}, rowLevelSecurity: [] });
    twin.rowLevelSecurity = [lookalike];
    expect(rowRuleSetNames([twin, CONTRIBUTOR, CONTRIBUTOR], [rule])).toEqual(['showcase_contributor']);
    expect(rowRuleSetNames([CONTRIBUTOR], [])).toEqual([]);
  });
});

/**
 * [#44927] The same question asked of a real plugin, both faces: the row filter
 * the read door composes for the caller, and the set its explanation names. A
 * set is named exactly where its rule is in the filter. The posture is
 * `isolated`, so the organization wall keeps the filter present, and the layer
 * `narrows`, where the rule is skipped.
 */
describe('[#44927] the plugin names the set exactly where its read door keeps the rule', () => {
  const FIELDS = { organization_id: { type: 'text' }, name: { type: 'text' }, assignee: { type: 'text' } };
  /** View All with none of the platform-operator capabilities: the showcase's auditor. */
  const AUDITOR = PermissionSetSchema.parse({ name: 'showcase_auditor', objects: { [OBJ]: { allowRead: true, allowExport: true, viewAllRecords: true } } });

  async function boot(extra: Record<string, unknown>) {
    const schema = { ...SCHEMA, fields: FIELDS, ...extra };
    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() },
      objectql: { registerMiddleware: vi.fn(), getSchema: () => schema, findOne: vi.fn(async (object: string, query?: any) => { assertEngineFindOnePredicate(object, query); return null; }), find: vi.fn(async () => []) },
      metadata: { get: async () => schema, list: async () => [MEMBER, AUDITOR, CONTRIBUTOR] },
      'org-scoping': { name: 'com.objectstack.org-scoping' },
    };
    const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      registerService: vi.fn(),
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    await plugin.init(ctx as any);
    await plugin.start(ctx as any);
    return plugin;
  }

  const KINDS: Array<[string, Record<string, unknown>, boolean]> = [
    ['an ordinary object', {}, false],
    ['a private object', { access: { default: 'private' } }, true],
    ['an object with tenancy off', { tenancy: { enabled: false } }, true],
    ['an object the sign-in library manages', { managedBy: 'better-auth' }, true],
  ];
  const HOLDERS: Array<[string, string[], boolean]> = [
    ['a View All holder', ['showcase_auditor', 'showcase_contributor'], true],
    ['a caller without View All', ['showcase_contributor'], false],
  ];

  for (const [kind, extra, permits] of KINDS) {
    for (const [holder, permissions, viewAll] of HOLDERS) {
      const skipped = permits && viewAll;
      it(`${kind}, ${holder}: the door ${skipped ? 'skips' : 'keeps'} the rule, and the answer names ${skipped ? 'none' : 'its set'}`, async () => {
        const plugin = await boot(extra);
        const context = { userId: 'u1', tenantId: 'org-1', email: 'm@example.com', positions: [], permissions, posture: 'MEMBER' };
        const filter = await (plugin as any).getReadFilter(OBJ, context);
        const walled = !('tenancy' in extra);
        const parts = [...(walled ? [{ organization_id: 'org-1' }] : []), ...(skipped ? [] : [{ assignee: 'm@example.com' }])];
        expect(filter ?? null).toEqual(parts.length > 1 ? { $and: parts } : parts[0] ?? null);
        for (const operation of ['read', 'export'] as const) {
          const decision = await (plugin as any).explainAccessForCaller({ object: OBJ, operation }, context);
          const rls = decision.layers.find((l: { layer: string }) => l.layer === 'rls');
          expect(rls.contributors.map((c: { name: string }) => c.name)).toEqual(skipped ? [] : ['showcase_contributor']);
        }
      });
    }
  }
});
