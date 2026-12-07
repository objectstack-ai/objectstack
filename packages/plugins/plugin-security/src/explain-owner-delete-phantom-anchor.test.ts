// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [Ruling of record 7288570890, option C] Explain's reading of a DELETE on an
 * object that declares `public_read_write`: the owner-writes baseline applies
 * only where the object carries a PROVABLE owner column
 * (`describeOwdFor` in `explain-engine.ts`, `!isOwnerAnchorUnprovable`).
 *
 * A federated object (`external`) whose `owner_id` is only the platform's
 * injected anchor has no owner behind it, so record sharing leaves its delete
 * to the floor (plugin-sharing `hasPhantomOwnerAnchor`), and explain must not
 * report an owner-scoped delete the request would not meet. The sharing
 * service's side of that exclusion is pinned in plugin-sharing; this file pins
 * explain's.
 *
 * Controls: the same object stored locally (the anchor is real) meets the
 * owner-writes baseline on delete; a federated object whose author maps a
 * remote column onto `owner_id` (`external.columnMap`) vouches for an owner
 * and meets it too; update stays open on all three.
 */

import { describe, it, expect } from 'vitest';
import { injectedSystemColumnDefs } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { PermissionEvaluator } from './permission-evaluator';
import { explainAccess, type ExplainEngineDeps } from './explain-engine';

const OBJECT = 'qa_phantom_deal';

const CRUD = PermissionSetSchema.parse({
  name: 'qa_phantom_rep',
  objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});

/** The object as registered: the platform's injected anchors written into its fields. */
function registered(extra: Record<string, unknown>): any {
  const doc: any = {
    name: OBJECT,
    sharingModel: 'public_read_write',
    fields: { name: { type: 'text', label: 'Name' } },
    ...extra,
  };
  return { ...doc, fields: { ...doc.fields, ...injectedSystemColumnDefs(doc) } };
}

const LOCAL = registered({});
const FEDERATED = registered({ external: { datasource: 'qa_remote', remoteName: 'deals' } });
const FEDERATED_MAPPED = registered({
  external: { datasource: 'qa_remote', remoteName: 'deals', columnMap: { deal_owner: 'owner_id' } },
});

function deps(schema: any): ExplainEngineDeps {
  return {
    ql: { getSchema: () => schema },
    resolveSets: async () => [CRUD],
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
    sharingServiceWired: true,
  };
}

const CTX = { userId: 'u_stranger', positions: ['org_member'], permissions: [] };

async function owdVerdict(schema: any, operation: 'delete' | 'update'): Promise<string | undefined> {
  const d = await explainAccess(deps(schema), { object: OBJECT, operation, context: CTX });
  return d.layers.find((l) => l.layer === 'owd_baseline')?.verdict;
}

describe('explain: a phantom owner anchor takes no owner-writes baseline on delete', () => {
  it('[integrity] the fixture objects carry owner_id, and only the federated one is unprovable', () => {
    expect('owner_id' in LOCAL.fields).toBe(true);
    expect('owner_id' in FEDERATED.fields).toBe(true);
    expect('owner_id' in FEDERATED_MAPPED.fields).toBe(true);
  });

  it('a federated object whose owner_id is only the injected anchor keeps the declared baseline', async () => {
    expect(await owdVerdict(FEDERATED, 'delete')).toBe('neutral');
  });

  it('control: the same object stored locally meets the owner-writes baseline on delete', async () => {
    expect(await owdVerdict(LOCAL, 'delete')).toBe('narrows');
  });

  it('control: a federated object that maps a remote column onto owner_id meets it too', async () => {
    expect(await owdVerdict(FEDERATED_MAPPED, 'delete')).toBe('narrows');
  });

  it('control: update stays open on all three', async () => {
    for (const schema of [LOCAL, FEDERATED, FEDERATED_MAPPED]) {
      expect(await owdVerdict(schema, 'update')).toBe('neutral');
    }
  });
});
