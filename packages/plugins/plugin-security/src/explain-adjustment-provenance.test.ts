// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] Explain's adjustment provenance is read-only
 * output: for the phase-1 seed cases Setup's dialog draws — allowed through a
 * position, allowed through a personal exception, denied — `allowed` is what
 * the dialog's fixture holds, read here from this package's byte-identical
 * copy (`explain-readonly-output-fields.seed.json`, the copy of
 * `ui/packages/app-shell/src/views/setup/accessOverview/explainSeedCases.fixture.json`
 * the two files keep in step), and no adjustment field appears where nothing
 * is adjusted.
 *
 * What the fields say on an adjusted set is read over HTTP on a real engine
 * (`packages/runtime/src/access-impact-door.http.pin.test.ts`).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { PermissionEvaluator } from './permission-evaluator';
import { explainAccess, type ExplainEngineDeps } from './explain-engine';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(HERE, 'explain-readonly-output-fields.seed.json'), 'utf8')) as Record<'position' | 'exception' | 'denied', { allowed: boolean; object: string; operation: string }>;

const OBJECT = 'deal';
const SCHEMA = { name: OBJECT, sharingModel: 'private', fields: { owner_id: { type: 'lookup' } } };
const SALES = PermissionSetSchema.parse({
  name: 'crm_sales_user',
  objects: { [OBJECT]: { allowRead: true, allowEdit: true, readScope: 'own_and_reports', writeScope: 'own_and_reports' } },
});
const EXCEPTION = PermissionSetSchema.parse({ name: 'deal_desk', objects: { [OBJECT]: { allowRead: true, allowEdit: true } } });
const BASELINE = PermissionSetSchema.parse({ name: 'member_default', objects: { [OBJECT]: { allowRead: true } } });

function deps(sets: unknown[]): ExplainEngineDeps {
  return {
    ql: bindTestSecurityCatalog({ getSchema: () => SCHEMA }, {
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
  position: {
    sets: [SALES, BASELINE],
    context: { userId: 'u1', posture: 'MEMBER', positions: ['sales_rep'], permissions: ['crm_sales_user', 'member_default'], directPermissions: [] },
  },
  exception: {
    sets: [EXCEPTION, BASELINE],
    context: { userId: 'u2', posture: 'MEMBER', positions: [], permissions: ['deal_desk', 'member_default'], directPermissions: ['deal_desk'] },
  },
  denied: {
    sets: [BASELINE],
    context: { userId: 'u3', posture: 'MEMBER', positions: [], permissions: ['member_default'], directPermissions: [] },
  },
} as const;

describe('explain adjustment provenance: the phase-1 seed cases are unchanged', () => {
  for (const key of Object.keys(CASES) as Array<keyof typeof CASES>) {
    it(`${key}: allowed is the dialog fixture's, and no adjustment field appears`, async () => {
      const seed = FIXTURE[key];
      const decision = await explainAccess(deps([...CASES[key].sets]), {
        object: seed.object, operation: seed.operation as any, context: { ...CASES[key].context },
      });
      expect(decision.allowed).toBe(seed.allowed);
      const text = JSON.stringify(decision);
      expect(text).not.toContain('"adjustment"');
      expect(text).not.toContain('"appDefault"');
      expect(text).not.toContain('"removed"');
    });
  }
});
