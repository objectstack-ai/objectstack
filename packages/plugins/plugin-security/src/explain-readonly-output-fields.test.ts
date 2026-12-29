// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Maintainer ruling 「允许加只读字段」: explain gains three read-only OUTPUT
 * fields, so Setup's "check a person's access" dialog can answer in plain
 * words without parsing English prose —
 *
 *  - a granting `permission_set` contributor's `source` (the channel `via`
 *    names), on the `object_crud` and `vama_bypass` layers;
 *  - the `depth` layer's `scope` (the depth its `detail` names);
 *  - the `owd_baseline` layer's `owd { model, effect }`.
 *
 * Two halves are pinned here. The first: with the three fields taken away,
 * the decision is exactly the one the engine answered before they existed —
 * `allowed`, every layer, every verdict, every `via` and every `detail` — for
 * the seed cases the dialog draws (allowed through a position, allowed
 * through a personal exception, denied) and the baseline. The second: what
 * the three fields say for those same inputs.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExplainDecisionSchema, PermissionSetSchema } from '@objectstack/spec/security';
import { PermissionEvaluator } from './permission-evaluator';
import { explainAccess, type ExplainEngineDeps } from './explain-engine';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const OBJECT = 'deal';
const SCHEMA = { name: OBJECT, sharingModel: 'private', fields: { owner_id: { type: 'lookup' } } };
const OPEN_SCHEMA = { name: OBJECT, fields: { owner_id: { type: 'lookup' } } };

const SALES = PermissionSetSchema.parse({
  name: 'crm_sales_user',
  objects: { [OBJECT]: { allowRead: true, allowEdit: true, readScope: 'own_and_reports', writeScope: 'own_and_reports' } },
});
const EXCEPTION = PermissionSetSchema.parse({
  name: 'deal_desk',
  objects: { [OBJECT]: { allowRead: true, allowEdit: true } },
});
/** The default lets the record's own company see and change. */
const COMPANY_SCHEMA = { ...SCHEMA, sharingModel: 'company_read_write', fields: { ...SCHEMA.fields, owning_company_id: { type: 'lookup' } } };
const EXTERNAL_BASELINE = PermissionSetSchema.parse({ name: 'external_default', objects: { [OBJECT]: { allowRead: true, allowEdit: true } } });
const BASELINE = PermissionSetSchema.parse({ name: 'member_default', objects: { [OBJECT]: { allowRead: true } } });

function deps(schema: Record<string, unknown>, sets: unknown[]): ExplainEngineDeps {
  return {
    ql: bindTestSecurityCatalog({ getSchema: () => schema }, {
      positions: [{ name: 'sales_rep', permissionSets: ['crm_sales_user'] }],
      permissions: [SALES, EXCEPTION, BASELINE],
    }) as any,
    resolveSets: async () => sets as any,
    evaluator: new PermissionEvaluator(),
    getObjectSecurityMeta: async () => ({
      isPrivate: false,
      requiredPermissions: { all: [], read: [], create: [], update: [], delete: [] },
      fieldRequiredPermissions: {},
    }),
    requiredCaps: () => [],
    computeRlsFilter: async () => null,
    getFieldMask: () => ({}),
    getPartialMaskRules: async () => ({}),
    baselinePermissionSets: ['member_default'],
    tenancyPosture: 'single',
  };
}

const CASES = {
  /** Allowed through a position: `sales_rep`'s definition names `crm_sales_user`. */
  position: {
    deps: () => deps(SCHEMA, [SALES, BASELINE]),
    context: { userId: 'u1', posture: 'MEMBER', positions: ['sales_rep'], permissions: ['crm_sales_user', 'member_default'], directPermissions: [] },
  },
  /** Allowed through a personal exception: the user's own grant row names `deal_desk`. */
  exception: {
    deps: () => deps(SCHEMA, [EXCEPTION, BASELINE]),
    context: { userId: 'u2', posture: 'MEMBER', positions: [], permissions: ['deal_desk', 'member_default'], directPermissions: ['deal_desk'] },
  },
  /** Denied: only the baseline is held, and it grants no edit. */
  denied: {
    deps: () => deps(SCHEMA, [BASELINE]),
    context: { userId: 'u3', posture: 'MEMBER', positions: [], permissions: ['member_default'], directPermissions: [] },
  },
  /** Own company in the default, to a member: the depth is still `own`. */
  company: {
    deps: () => deps(COMPANY_SCHEMA, [EXCEPTION, BASELINE]),
    context: { userId: 'u4', posture: 'MEMBER', positions: ['org_member'], permissions: ['deal_desk', 'member_default'], directPermissions: ['deal_desk'] },
  },
  /** The same default, to an external member, whom it opens nothing. */
  companyExternal: {
    deps: () => ({ ...deps(COMPANY_SCHEMA, [EXTERNAL_BASELINE]), externalGrantSpeaks: () => false }),
    context: { userId: 'u5', posture: 'EXTERNAL', audience: 'external', positions: ['org_external'], permissions: ['external_default'], directPermissions: [] },
  },
} as const;

async function decide(key: keyof typeof CASES, operation: 'read' | 'update' = 'update') {
  const c = CASES[key];
  return explainAccess(c.deps(), { object: OBJECT, operation, context: { ...c.context } });
}

/** The decision with the three read-only fields taken away: what the engine answered before them. */
function withoutReadOnlyFields(decision: unknown): unknown {
  const copy = JSON.parse(JSON.stringify(decision)) as { layers: Array<Record<string, unknown>> };
  for (const layer of copy.layers) {
    delete layer.scope;
    delete layer.owd;
    for (const c of (layer.contributors ?? []) as Array<Record<string, unknown>>) delete c.source;
  }
  return copy;
}

/** A context as one the resolver did not build: no split of the user's own grants. */
function withoutSplit(context: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...context };
  delete copy.directPermissions;
  return copy;
}

const layer = (d: { layers: Array<{ layer: string }> }, id: string) => d.layers.find((l) => l.layer === id) as any;

/**
 * The seed cases as the engine answers them, fields and all. Setup's
 * dialog test draws a byte-identical copy
 * (`ui/packages/app-shell/src/views/setup/accessOverview/explainSeedCases.fixture.json`),
 * so its 能 / 不能 and source are read from what the engine answers for these
 * inputs; the two files change together.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const SEED = JSON.parse(readFileSync(join(HERE, 'explain-readonly-output-fields.seed.json'), 'utf8')) as Record<
  keyof typeof CASES,
  unknown
>;

describe('explain read-only output fields: every existing field is unchanged for the same inputs', () => {
  // With the read-only fields taken away, the decision is the seed's with
  // them taken away: `allowed`, every layer, verdict, `via` and `detail`.
  // This half was run green against the engine as it stood before the fields
  // existed, so the seed minus the fields IS the pre-change answer.
  for (const key of Object.keys(CASES) as Array<keyof typeof CASES>) {
    it(`${key}: the decision minus the read-only fields is the pre-change answer`, async () => {
      expect(withoutReadOnlyFields(await decide(key))).toEqual(withoutReadOnlyFields(SEED[key]));
    });
  }

  it('the seed cases are what the dialog draws: allowed via a position, via a personal exception, and denied', () => {
    expect((SEED.position as { allowed: boolean }).allowed).toBe(true);
    expect((SEED.exception as { allowed: boolean }).allowed).toBe(true);
    expect((SEED.denied as { allowed: boolean }).allowed).toBe(false);
  });

  it('every decision, fields and all, still parses as the published contract', async () => {
    for (const key of Object.keys(CASES) as Array<keyof typeof CASES>) {
      expect(ExplainDecisionSchema.safeParse(await decide(key)).success, key).toBe(true);
    }
  });
});

describe('explain read-only output fields: what they say', () => {
  it('the engine answers each seed case exactly as the dialog\'s fixture holds it', async () => {
    for (const key of Object.keys(CASES) as Array<keyof typeof CASES>) {
      expect(await decide(key), key).toEqual(SEED[key]);
    }
  });

  it('a set a held position\'s definition names is sourced to that position', async () => {
    const d = await decide('position');
    expect(layer(d, 'object_crud').contributors).toEqual([
      { kind: 'permission_set', name: 'crm_sales_user', via: 'position:sales_rep', source: { kind: 'position', position: 'sales_rep' } },
    ]);
    // The principal layer's list of held sets keeps `via` alone.
    for (const c of layer(d, 'principal').contributors) expect(c, c.name).not.toHaveProperty('source');
  });

  it('a set the member baseline grants is a baseline source', async () => {
    expect(layer(await decide('denied', 'read'), 'object_crud').contributors).toEqual([
      { kind: 'permission_set', name: 'member_default', via: 'additive baseline (ADR-0090 D5)', source: { kind: 'baseline' } },
    ]);
  });

  it('a set the user\'s own grant row names is a direct source', async () => {
    expect(layer(await decide('exception'), 'object_crud').contributors[0].source).toEqual({ kind: 'direct' });
  });

  it('a set held both directly and through a held position names both', async () => {
    const d = await explainAccess(deps(SCHEMA, [SALES]), {
      object: OBJECT,
      operation: 'update',
      context: { userId: 'u4', posture: 'MEMBER', positions: ['sales_rep'], permissions: ['crm_sales_user'], directPermissions: ['crm_sales_user'] },
    });
    expect(layer(d, 'object_crud').contributors[0]).toMatchObject({
      via: 'direct grant + position:sales_rep',
      source: { kind: 'direct', position: 'sales_rep' },
    });
  });

  it('no source where the position definitions cannot be read', async () => {
    const unreadable = { ...deps(SCHEMA, [SALES]), ql: { getSchema: () => SCHEMA } as any };
    const d = await explainAccess(unreadable, {
      object: OBJECT, operation: 'update', context: { ...CASES.position.context },
    });
    const c = layer(d, 'object_crud').contributors[0];
    expect(c.via).toBe('direct grant or position definition (the position definitions could not be read)');
    expect(c).not.toHaveProperty('source');
  });

  it('no source where the user\'s direct grants could not be read: a position source would deny a direct grant the engine never saw', async () => {
    const d = await explainAccess(deps(SCHEMA, [SALES]), {
      object: OBJECT, operation: 'update', context: { ...withoutSplit(CASES.position.context), directPermissionsUnread: true },
    });
    const c = layer(d, 'object_crud').contributors[0];
    expect(c.via).toBe('position:sales_rep (whether a direct grant also names it could not be read)');
    expect(c).not.toHaveProperty('source');
  });

  it('no source where the context carries no split at all (an agent, guest or system explaining itself)', async () => {
    const held = await explainAccess(deps(SCHEMA, [SALES]), {
      object: OBJECT, operation: 'update', context: withoutSplit(CASES.position.context),
    });
    expect(layer(held, 'object_crud').contributors[0]).toMatchObject({ name: 'crm_sales_user', via: 'position:sales_rep' });
    expect(layer(held, 'object_crud').contributors[0]).not.toHaveProperty('source');
    const own = await explainAccess(deps(SCHEMA, [EXCEPTION]), {
      object: OBJECT, operation: 'update', context: withoutSplit(CASES.exception.context),
    });
    expect(layer(own, 'object_crud').contributors[0]).toMatchObject({ name: 'deal_desk', via: 'direct grant' });
    expect(layer(own, 'object_crud').contributors[0]).not.toHaveProperty('source');
    // The baseline is the engine's own configuration, read without the split.
    const base = await explainAccess(deps(SCHEMA, [BASELINE]), {
      object: OBJECT, operation: 'read', context: { userId: 'u5', posture: 'MEMBER', positions: [], permissions: ['member_default'] },
    });
    expect(layer(base, 'object_crud').contributors[0].source).toEqual({ kind: 'baseline' });
  });

  it('no source for a set neither the split nor a held position names', async () => {
    // Held (in `permissions`), read split, no grant row and no position
    // definition names it: conferred another way, so not a direct source.
    const d = await explainAccess(deps(SCHEMA, [EXCEPTION]), {
      object: OBJECT, operation: 'update', context: { ...CASES.exception.context, directPermissions: [] },
    });
    expect(layer(d, 'object_crud').contributors[0].name).toBe('deal_desk');
    expect(layer(d, 'object_crud').contributors[0]).not.toHaveProperty('source');
    // `viaOf`'s bare 'resolved': a granting set the context does not list.
    const r = await explainAccess(deps(SCHEMA, [EXCEPTION]), {
      object: OBJECT, operation: 'update', context: { ...CASES.exception.context, permissions: ['member_default'], directPermissions: [] },
    });
    expect(layer(r, 'object_crud').contributors[0]).toMatchObject({ name: 'deal_desk', via: 'resolved' });
    expect(layer(r, 'object_crud').contributors[0]).not.toHaveProperty('source');
  });

  it('the depth layer carries the scope its detail names, and none where the axis does not apply', async () => {
    expect(layer(await decide('position'), 'depth').scope).toBe('own_and_reports');
    expect(layer(await decide('exception'), 'depth').scope).toBe('own');
    const open = await explainAccess(deps({ ...OPEN_SCHEMA, sharingModel: 'public_read_write' }, [SALES]), {
      object: OBJECT, operation: 'update', context: { ...CASES.position.context },
    });
    expect(layer(open, 'depth').verdict).toBe('not_applicable');
    expect(layer(open, 'depth')).not.toHaveProperty('scope');
  });

  it('the owd_baseline layer carries the declared model and the effect this operation meets', async () => {
    expect(layer(await decide('position'), 'owd_baseline').owd).toEqual({ model: 'private', effect: 'private' });
    const readOnly = await explainAccess(deps({ ...OPEN_SCHEMA, sharingModel: 'public_read' }, [SALES]), {
      object: OBJECT, operation: 'update', context: { ...CASES.position.context },
    });
    expect(layer(readOnly, 'owd_baseline').owd).toEqual({ model: 'public_read', effect: 'read' });
    const undeclared = await explainAccess(deps(OPEN_SCHEMA, [SALES]), {
      object: OBJECT, operation: 'read', context: { ...CASES.position.context },
    });
    expect(layer(undeclared, 'owd_baseline').owd).toEqual({ model: null, effect: 'private' });
  });

  it('only the depth and owd_baseline layers carry scope and owd', async () => {
    const d = await decide('position');
    for (const l of d.layers) {
      if (l.layer !== 'depth') expect(l, l.layer).not.toHaveProperty('scope');
      if (l.layer !== 'owd_baseline') expect(l, l.layer).not.toHaveProperty('owd');
    }
  });
});

