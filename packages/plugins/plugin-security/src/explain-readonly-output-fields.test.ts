// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Maintainer ruling 「允许加只读字段」: explain gains three read-only OUTPUT
 * fields, so Setup's "check a person's access" dialog can answer in plain
 * words without parsing English prose —
 *
 *  - a `permission_set` contributor's `source` (the channel `via` names);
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

const layer = (d: { layers: Array<{ layer: string }> }, id: string) => d.layers.find((l) => l.layer === id) as any;

/**
 * What the engine answered for each case BEFORE the read-only fields existed,
 * as it published each layer: layer, verdict, detail and contributors (`via`
 * and all). Measured on the engine as it stood at the base of this change;
 * the read-only fields are the only difference this change may make.
 */
const PRINCIPAL_DETAIL = (who: string, positions: string, sets: string) =>
  `Principal ${who} holds position(s) [${positions}] resolving to permission set(s) [${sets}] (union-merged, most-permissive).`;
const PRIVATE_OWD_DETAIL = 'Record baseline (OWD) is private: rows are owner-visible only; sharing can only WIDEN from here.';
const SHARING_WIDENS = 'Record shares, sharing rules and team grants OR-in additional rows at query time (record-level; evaluate per record via the sharing service).';
const depthDetail = (scope: string) =>
  `Effective write depth: '${scope}' (ADR-0057 D1 — widest across granting sets; assignment BU anchors narrow which unit 'unit*' means, ADR-0090 Addendum).`;

describe('explain read-only output fields: every existing field is unchanged for the same inputs', () => {
  it('allowed through a position', async () => {
    const d = withoutReadOnlyFields(await decide('position')) as any;
    expect(d.allowed).toBe(true);
    expect(d.principal).toEqual({ userId: 'u1', positions: ['sales_rep'], permissionSets: ['crm_sales_user', 'member_default'], posture: 'MEMBER' });
    expect(layer(d, 'principal')).toEqual({
      layer: 'principal',
      kernelTier: 'layer_1_business',
      verdict: 'neutral',
      detail: PRINCIPAL_DETAIL('u1', 'sales_rep', 'crm_sales_user, member_default'),
      contributors: [
        { kind: 'position', name: 'sales_rep' },
        { kind: 'permission_set', name: 'crm_sales_user', via: 'position:sales_rep' },
        { kind: 'permission_set', name: 'member_default', via: 'additive baseline (ADR-0090 D5)' },
      ],
    });
    expect(layer(d, 'object_crud')).toEqual({
      layer: 'object_crud',
      kernelTier: 'layer_1_business',
      verdict: 'grants',
      detail: "update on 'deal' is granted by [crm_sales_user].",
      contributors: [{ kind: 'permission_set', name: 'crm_sales_user', via: 'position:sales_rep' }],
    });
    expect(layer(d, 'owd_baseline')).toEqual({
      layer: 'owd_baseline', kernelTier: 'layer_1_business', verdict: 'narrows', detail: PRIVATE_OWD_DETAIL, contributors: [],
    });
    expect(layer(d, 'depth')).toEqual({
      layer: 'depth', kernelTier: 'layer_1_business', verdict: 'widens', detail: depthDetail('own_and_reports'), contributors: [],
    });
    expect(layer(d, 'sharing')).toEqual({
      layer: 'sharing', kernelTier: 'layer_1_business', verdict: 'widens', detail: SHARING_WIDENS, contributors: [],
    });
    expect(d.layers.map((l: { layer: string; verdict: string }) => `${l.layer}:${l.verdict}`)).toEqual([
      'principal:neutral', 'object_crud:grants', 'fls:not_applicable', 'owd_baseline:narrows', 'depth:widens',
      'sharing:widens', 'vama_bypass:not_applicable', 'rls:neutral',
    ]);
  });

  it('allowed through a personal exception', async () => {
    const d = withoutReadOnlyFields(await decide('exception')) as any;
    expect(d.allowed).toBe(true);
    expect(layer(d, 'principal').contributors).toEqual([
      { kind: 'permission_set', name: 'deal_desk', via: 'direct grant' },
      { kind: 'permission_set', name: 'member_default', via: 'additive baseline (ADR-0090 D5)' },
    ]);
    expect(layer(d, 'object_crud')).toEqual({
      layer: 'object_crud',
      kernelTier: 'layer_1_business',
      verdict: 'grants',
      detail: "update on 'deal' is granted by [deal_desk].",
      contributors: [{ kind: 'permission_set', name: 'deal_desk', via: 'direct grant' }],
    });
    expect(layer(d, 'depth')).toEqual({
      layer: 'depth', kernelTier: 'layer_1_business', verdict: 'neutral', detail: depthDetail('own'), contributors: [],
    });
  });

  it('denied', async () => {
    const d = withoutReadOnlyFields(await decide('denied')) as any;
    expect(d.allowed).toBe(false);
    expect(layer(d, 'object_crud')).toEqual({
      layer: 'object_crud',
      kernelTier: 'layer_1_business',
      verdict: 'denies',
      detail: "No resolved permission set grants update on 'deal'.",
      contributors: [],
    });
    expect(layer(d, 'owd_baseline')).toEqual({
      layer: 'owd_baseline', kernelTier: 'layer_1_business', verdict: 'narrows', detail: PRIVATE_OWD_DETAIL, contributors: [],
    });
  });

  it('every decision, fields and all, still parses as the published contract', async () => {
    for (const key of Object.keys(CASES) as Array<keyof typeof CASES>) {
      expect(ExplainDecisionSchema.safeParse(await decide(key)).success, key).toBe(true);
    }
  });
});

describe('explain read-only output fields: what they say', () => {
  it('a set a held position\'s definition names is sourced to that position', async () => {
    const d = await decide('position');
    expect(layer(d, 'object_crud').contributors).toEqual([
      { kind: 'permission_set', name: 'crm_sales_user', via: 'position:sales_rep', source: { kind: 'position', position: 'sales_rep' } },
    ]);
    expect(layer(d, 'principal').contributors.find((c: { name: string }) => c.name === 'member_default').source)
      .toEqual({ kind: 'baseline' });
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

describe('TEMP dump', () => {
  it('dump', async () => {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(CASES) as Array<keyof typeof CASES>) out[key] = await decide(key);
    // eslint-disable-next-line no-console
    console.log('DUMP>>' + JSON.stringify(out) + '<<DUMP');
  });
});
