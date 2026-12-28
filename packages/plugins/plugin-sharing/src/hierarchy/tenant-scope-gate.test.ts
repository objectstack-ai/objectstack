// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Gate: a PRIVATE object granted a hierarchy scope (unit / unit_and_below /
// own_and_reports) MUST be tenant-scoped (carry an organization_id column),
// else the platform's Layer-0 tenant filter is inert and the widened owner set
// is the only isolation. Fail-closed at author/boot time.
import { describe, it, expect } from 'vitest';
import { applySystemFields } from '@objectstack/objectql';
import {
  validatePrivateHierarchyTenantScoping,
  SECURITY_PRIVATE_HIERARCHY_NOT_TENANT_SCOPED,
} from './tenant-scope-gate.js';

const orgField = { name: 'organization_id', type: 'lookup', reference_to: 'sys_organization' };
const ownerField = { name: 'owner_id', type: 'lookup', reference_to: 'sys_user' };

describe('validatePrivateHierarchyTenantScoping', () => {
  it('flags a private, org-LESS object granted a hierarchy readScope (fail-closed)', () => {
    const stack = {
      objects: [{ name: 'deal', sharingModel: 'private', external: true, fields: [ownerField] }],
      permissions: [{ name: 'sales', objects: { deal: { allowRead: true, readScope: 'unit' } } }],
    };
    const findings = validatePrivateHierarchyTenantScoping(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: SECURITY_PRIVATE_HIERARCHY_NOT_TENANT_SCOPED,
      where: 'object "deal"',
      path: 'permissions[0].objects.deal.readScope',
    });
  });

  it('treats an UNSET sharingModel as private (ADR-0090 D1 fail-closed default)', () => {
    const stack = {
      objects: [{ name: 'deal', external: true, fields: [ownerField] }], // no sharingModel → private
      permissions: [{ name: 'sales', objects: { deal: { readScope: 'own_and_reports' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(1);
  });

  it('flags a hierarchy WRITE scope too', () => {
    const stack = {
      objects: [{ name: 'deal', sharingModel: 'private', external: true, fields: [ownerField] }],
      permissions: [{ name: 'sales', objects: { deal: { writeScope: 'unit_and_below' } } }],
    };
    const f = validatePrivateHierarchyTenantScoping(stack);
    expect(f).toHaveLength(1);
    expect(f[0].path).toBe('permissions[0].objects.deal.writeScope');
  });

  it('CLEAN when the private object carries an organization_id column', () => {
    const stack = {
      objects: [{ name: 'deal', sharingModel: 'private', fields: [ownerField, orgField] }],
      permissions: [{ name: 'sales', objects: { deal: { readScope: 'unit' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(0);
  });

  it('accepts the name-keyed-map field form for org detection', () => {
    const stack = {
      objects: [{ name: 'deal', sharingModel: 'private', fields: { owner_id: {}, organization_id: {} } }],
      permissions: [{ name: 'sales', objects: { deal: { readScope: 'unit' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(0);
  });

  it('CLEAN for non-hierarchy scopes (own / org) — those never widen cross-owner', () => {
    const stack = {
      objects: [{ name: 'deal', sharingModel: 'private', fields: [ownerField] }],
      permissions: [
        { name: 'a', objects: { deal: { readScope: 'own' } } },
        { name: 'b', objects: { deal: { readScope: 'org' } } },
      ],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(0);
  });

  it('CLEAN for a public object (Layer 0 not the isolation mechanism there)', () => {
    const stack = {
      objects: [{ name: 'kb', sharingModel: 'public_read', fields: [ownerField] }],
      permissions: [{ name: 'x', objects: { kb: { readScope: 'unit' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(0);
  });

  it('ignores system (sys_*) objects — isolated by RLS/bypass, not app OWD', () => {
    const stack = {
      objects: [{ name: 'sys_thing', sharingModel: 'private', fields: [ownerField] }],
      permissions: [{ name: 'x', objects: { sys_thing: { readScope: 'unit' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(0);
  });

  describe('the "*" entry of a permission set', () => {
    const outside = { name: 'deal', sharingModel: 'private', external: { remoteName: 'deals' }, fields: [ownerField] };
    const judge = (object: Record<string, unknown>, objects: Record<string, unknown>) =>
      validatePrivateHierarchyTenantScoping({ objects: [object], permissions: [{ name: 'x', objects }] });

    it('gives its depth on an object the set does not name', () => {
      expect(judge(outside, { '*': { readScope: 'unit' } }).map((f) => [f.where, f.path]))
        .toEqual([['object "deal"', 'permissions[0].objects.*.readScope']]);
    });

    it('CLEAN where the set names the object, where the object takes no wildcard, and where it has the column', () => {
      expect(judge(outside, { '*': { readScope: 'unit' }, deal: { allowRead: true } })).toEqual([]);
      expect(judge({ ...outside, access: { default: 'private' } }, { '*': { readScope: 'unit' } })).toEqual([]);
      expect(judge({ name: 'deal', sharingModel: 'private', fields: [ownerField] }, { '*': { readScope: 'unit' } })).toEqual([]);
    });
  });

  it('flags once per offending (object, permission-set) pairing', () => {
    const stack = {
      objects: [{ name: 'deal', sharingModel: 'private', external: true, fields: [ownerField] }],
      permissions: [
        { name: 'sales', objects: { deal: { readScope: 'unit' } } },
        { name: 'mgmt', objects: { deal: { readScope: 'unit_and_below' } } },
      ],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(2);
  });

  it('tolerates a malformed / empty stack', () => {
    expect(validatePrivateHierarchyTenantScoping({} as any)).toEqual([]);
    expect(validatePrivateHierarchyTenantScoping(null as any)).toEqual([]);
    expect(validatePrivateHierarchyTenantScoping({ objects: [], permissions: [] })).toEqual([]);
  });
});

// ── declared fields are not the physical schema ────────────────
describe('engine-injected organization_id', () => {
  const ownerOnly = [{ name: 'owner_id', type: 'lookup', reference_to: 'sys_user' }];

  it('an ENGINE-MANAGED private object with a hierarchy grant is CLEAN even with no declared org field', () => {
    // The crm_contract shape from the measured incident: app authors never
    // declare organization_id (the engine injects it at registration), and the
    // sweep fail-closed a healthy deployment's own_and_reports on it.
    const stack = {
      objects: [{ name: 'crm_contract', sharingModel: 'private', fields: ownerOnly }],
      permissions: [{ name: 'sales_manager', objects: { crm_contract: { writeScope: 'own_and_reports' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(0);
  });

  it('a non-default DATASOURCE-mapped object without the declared column is still flagged', () => {
    const stack = {
      objects: [{ name: 'legacy_orders', sharingModel: 'private', datasource: 'erp_mirror', fields: ownerOnly }],
      permissions: [{ name: 'ops', objects: { legacy_orders: { readScope: 'unit' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(1);
  });

  it('datasource "default" IS the engine — managed, therefore clean', () => {
    const stack = {
      objects: [{ name: 'deal', sharingModel: 'private', datasource: 'default', fields: ownerOnly }],
      permissions: [{ name: 'sales', objects: { deal: { readScope: 'unit' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(0);
  });

  it('the definition the registry adds to an external object is not a column of it', () => {
    const object = { name: 'legacy_orders', sharingModel: 'private', external: { remoteName: 'orders' }, fields: { owner_id: { type: 'lookup' } } };
    const registered = applySystemFields(object as never, { multiTenant: true });
    expect(Object.keys(registered.fields)).toContain('organization_id');
    expect(validatePrivateHierarchyTenantScoping({
      objects: [registered], permissions: [{ name: 'ops', objects: { legacy_orders: { readScope: 'unit' } } }],
    } as never)).toHaveLength(1);
  });

  it('an external object that DECLARES the column is clean (declaration still counts)', () => {
    const stack = {
      objects: [{
        name: 'legacy_orders', sharingModel: 'private', external: true,
        fields: [...ownerOnly, { name: 'organization_id', type: 'lookup', reference_to: 'sys_organization' }],
      }],
      permissions: [{ name: 'ops', objects: { legacy_orders: { readScope: 'unit' } } }],
    };
    expect(validatePrivateHierarchyTenantScoping(stack)).toHaveLength(0);
  });
});
