// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#8116] The injected-column definition tables + #7865 provenance derivation,
 * at their post-move home. The full decision matrix (every opt-out row, both
 * `fields` shapes, the fail directions) is pinned by the producer test that
 * moved WITH the metadata-core re-export —
 * `packages/metadata-core/test/injected-column-provenance.test.ts` — which now
 * doubles as the "nothing downstream breaks" proof: it imports every one of
 * these names from `@objectstack/metadata-core`'s index and must keep passing
 * against the shim unchanged. This file pins what is NEW here: the spec is the
 * declaration site (author-time consumers import from `@objectstack/spec/data`
 * with no runtime package on the path), and the newly-exported identity
 * predicate keeps the strip/provenance verdicts in one spelling.
 */

import { describe, it, expect } from 'vitest';

import {
  AUDIT_FIELD_DEFS,
  TENANT_SCOPE_FIELD_DEF,
  OWNER_FIELD_DEF,
  OWNING_COMPANY_FIELD_DEF,
  externalColumnMapTargets,
  injectedSystemColumnDefs,
  isInjectedColumnDefinition,
  isOwnerAnchorUnprovable,
  isWithdrawnOwningBusinessUnitColumn,
  platformProvisionsStorage,
  resolveInjectedColumnProvenance,
  unprovisionedInjectedColumns,
} from './injected-system-column-provenance';

/** The anchors #7865's showcase measurement counted on a federated object and the platform still adds. */
const MEASURED_ANCHORS = [
  'organization_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'owner_id',
] as const;

/** Every injected anchor today: those, the owning company, and the ownership `queue` (ADR-0142 D3). */
const INJECTED_ANCHORS = [...MEASURED_ANCHORS, 'owning_company_id', 'queue'] as const;

const external = () => ({
  name: 'showcase_ext_customer',
  external: { remoteName: 'customers' },
  fields: { email: { type: 'text', label: 'Email' } },
});

const local = () => ({
  name: 'showcase_customer',
  fields: { email: { type: 'text', label: 'Email' } },
});

describe('provenance derivation at its spec home — where the author-time linter can reach it', () => {
  it('marks every injected anchor unprovisioned on an external object, none on the local twin', () => {
    expect(unprovisionedInjectedColumns(external()).sort()).toEqual([...INJECTED_ANCHORS].sort());
    expect(unprovisionedInjectedColumns(local())).toEqual([]);
    for (const anchor of INJECTED_ANCHORS) {
      expect(resolveInjectedColumnProvenance(external(), anchor), anchor).toBe(
        'injected-unprovisioned',
      );
      expect(resolveInjectedColumnProvenance(local(), anchor), anchor).toBe(
        'injected-provisioned',
      );
    }
  });

  it("SECURITY DIRECTION: an author-declared organization_id on a federated object stays 'author'", () => {
    // #7859's recorded reasoning — a federated object may expose a REAL remote
    // organization_id, and its tenant wall must keep working. The lint warning
    // built on this derivation (#8116) must therefore stay silent here.
    const declaredReal = {
      ...external(),
      fields: {
        email: { type: 'text', label: 'Email' },
        organization_id: { type: 'text', label: 'Remote Org Key' },
      },
    };
    expect(resolveInjectedColumnProvenance(declaredReal, 'organization_id')).toBe('author');
    expect(unprovisionedInjectedColumns(declaredReal)).not.toContain('organization_id');
  });

  it('respects the injection opt-outs — a withheld anchor is absent even on external objects', () => {
    expect(resolveInjectedColumnProvenance({ ...external(), ownership: 'none' }, 'owner_id')).toBe(
      'absent',
    );
    expect(unprovisionedInjectedColumns({ ...external(), systemFields: false })).toEqual([]);
  });

  it('platformProvisionsStorage is the ADR-0015 external != null predicate, total over bare input', () => {
    expect(platformProvisionsStorage(local())).toBe(true);
    expect(platformProvisionsStorage(external())).toBe(false);
    expect(platformProvisionsStorage({ name: 'x', external: null })).toBe(true);
    expect(platformProvisionsStorage(undefined)).toBe(true);
  });

  it('isInjectedColumnDefinition (newly public) reproduces the strip/provenance identity verdict', () => {
    // Byte-identical copy of a table ⇒ the platform's anchor.
    expect(isInjectedColumnDefinition({ ...OWNER_FIELD_DEF }, OWNER_FIELD_DEF)).toBe(true);
    // Any mismatch — extra key, changed value, unrecognisable shape ⇒ the
    // author's field (the conservative direction the strip and #7859 rely on).
    expect(
      isInjectedColumnDefinition({ ...TENANT_SCOPE_FIELD_DEF, extra: true }, TENANT_SCOPE_FIELD_DEF),
    ).toBe(false);
    expect(
      isInjectedColumnDefinition(
        { ...TENANT_SCOPE_FIELD_DEF, readonly: false },
        TENANT_SCOPE_FIELD_DEF,
      ),
    ).toBe(false);
    expect(isInjectedColumnDefinition(true, TENANT_SCOPE_FIELD_DEF)).toBe(false);
  });

  it('injectedSystemColumnDefs serves the tables verbatim (the marker adds NOTHING to the data)', () => {
    const defs = injectedSystemColumnDefs(external());
    expect(defs.organization_id).toEqual(TENANT_SCOPE_FIELD_DEF);
    expect(defs.owner_id).toEqual(OWNER_FIELD_DEF);
    expect(defs.owning_business_unit_id).toBeUndefined();
    expect(defs.owning_company_id).toEqual(OWNING_COMPANY_FIELD_DEF);
    expect(defs.created_at).toEqual(AUDIT_FIELD_DEFS.created_at);
    // `id` is the driver's column — never in the defs, never in the marker.
    expect(defs.id).toBeUndefined();
    expect(resolveInjectedColumnProvenance(external(), 'id')).toBe('absent');
  });
});

describe('[ADR-0117] the owning_business_unit_id column earlier versions added', () => {
  /** Word for word what 17.0.0, 18.0.0 and 19.0.0 served. */
  const released = {
    type: 'lookup', reference: 'sys_business_unit', label: 'Owning Business Unit',
    required: false, hidden: true, readonly: true, system: true,
    description: 'Record-level business-unit ownership (ADR-0117 D1). Server-stamped scope anchor; NULL until the stamping middleware lands.',
  };

  it.each([
    ['as released', released],
    ['with its label served translated', { ...released, label: '所属业务单元' }],
    ['as main described it after 19.0.0', { ...released, deleteBehavior: 'restrict' }],
  ])('is recognised %s', (_what, def) => {
    expect(isWithdrawnOwningBusinessUnitColumn(def)).toBe(true);
  });

  it.each([
    ['an app\'s own lookup', { type: 'lookup', reference: 'sys_business_unit', label: 'Business Unit' }],
    ['one it describes itself', { ...released, description: 'The branch that sold it' }],
    ['one it does not mark system', { ...released, system: undefined }],
    ['one that points elsewhere', { ...released, reference: 'crm_branch' }],
    ['no definition', undefined],
    ['junk', []],
  ])('is not taken for %s', (_what, def) => {
    expect(isWithdrawnOwningBusinessUnitColumn(def)).toBe(false);
  });
});

describe('[#27425] owner anchor provable from declared metadata: the one reader', () => {
  const mapped = () => ({
    ...external(),
    external: { remoteName: 'customers', columnMap: { account_owner: 'owner_id' } },
  });

  it('answers unprovable for the injected anchor on an external object, in both document stages', () => {
    // Pre-injection (no `owner_id` key) and post-injection (the platform's own definition).
    expect(isOwnerAnchorUnprovable(external())).toBe(true);
    const registered = { ...external(), fields: { ...external().fields, owner_id: { ...OWNER_FIELD_DEF } } };
    expect(isOwnerAnchorUnprovable(registered)).toBe(true);
    expect(isOwnerAnchorUnprovable({ ...external(), fields: [{ name: 'owner_id', ...OWNER_FIELD_DEF }] })).toBe(true);
  });

  it('takes the columnMap arm the provenance verdict deliberately does not', () => {
    // The map names the remote column that carries the owner, so an owner is provable...
    expect(isOwnerAnchorUnprovable(mapped())).toBe(false);
    expect(externalColumnMapTargets(mapped(), 'owner_id')).toBe(true);
    // ...while the field itself is still the platform's anchor: provenance does not move,
    // which is what lets a write-path consumer tell "mapped" from "declared".
    expect(resolveInjectedColumnProvenance(mapped(), 'owner_id')).toBe('injected-unprovisioned');
  });

  it('a declared owner_id is provable; a local object and an object with no owner tier are not unprovable', () => {
    const declared = { ...external(), fields: { ...external().fields, owner_id: { type: 'lookup', reference: 'sys_user' } } };
    expect(isOwnerAnchorUnprovable(declared)).toBe(false);
    expect(isOwnerAnchorUnprovable(local())).toBe(false);
    expect(isOwnerAnchorUnprovable({ ...external(), ownership: 'none' })).toBe(false);
    expect(isOwnerAnchorUnprovable({ ...external(), systemFields: false })).toBe(false);
  });

  it('reads columnMap targets tolerantly and only as values (remote column → local field)', () => {
    // A KEY named owner_id is a remote column, not a mapping onto the local owner.
    const keyOnly = { ...external(), external: { remoteName: 'customers', columnMap: { owner_id: 'account_owner' } } };
    expect(externalColumnMapTargets(keyOnly, 'owner_id')).toBe(false);
    expect(isOwnerAnchorUnprovable(keyOnly)).toBe(true);
    for (const bad of [undefined, null, 'x', [], { external: 'x' }, { external: { columnMap: ['owner_id'] } }]) {
      expect(externalColumnMapTargets(bad, 'owner_id')).toBe(false);
    }
  });
});
