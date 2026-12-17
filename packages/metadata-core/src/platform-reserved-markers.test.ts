// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] The one predicate every door asks: which platform-reserved markers a
 * manifest declares, and the refusal that names them.
 */

import { describe, it, expect } from 'vitest';
import {
  isPlatformReservedMarkerError,
  platformReservedMarkerError,
  platformReservedMarkerRefusal,
  platformReservedMarkersOf,
} from './platform-reserved-markers.js';

describe('[#40601] platformReservedMarkersOf', () => {
  for (const ns of ['base', 'system', 'sys']) {
    it(`namespace '${ns}' is a marker`, () => {
      expect(platformReservedMarkersOf({ id: 'com.acme.x', namespace: ns })).toEqual([{ marker: 'namespace', value: ns }]);
    });
  }

  it("scope 'system' is a marker; 'project' and 'cloud' are not (cloud is out of this card)", () => {
    expect(platformReservedMarkersOf({ id: 'com.acme.x', scope: 'system' })).toEqual([{ marker: 'scope', value: 'system' }]);
    expect(platformReservedMarkersOf({ id: 'com.acme.x', scope: 'project' })).toEqual([]);
    expect(platformReservedMarkersOf({ id: 'com.acme.x', scope: 'cloud' })).toEqual([]);
  });

  it("an id under 'com.objectstack.' is a marker; look-alikes are not", () => {
    expect(platformReservedMarkersOf({ id: 'com.objectstack.audit' })).toEqual([{ marker: 'id', value: 'com.objectstack.audit' }]);
    for (const id of ['com.objectstack', 'com.objectstacks.x', 'com.acme.objectstack', 'app.objectstack.hotcrm']) {
      expect(platformReservedMarkersOf({ id }), id).toEqual([]);
    }
  });

  describe("the pair exemption: an installed platform base's paired customization id", () => {
    // A registry as the doors hand it: `SchemaRegistry.getPackage`'s row.
    const registry = (rows: Record<string, { source?: string; manifest?: { scope?: string } }>) => ({
      installed: (id: string) => rows[id],
    });
    const workbench = registry({ 'com.objectstack.workbench': { source: 'code', manifest: { scope: 'project' } } });

    it('is not a marker when the base is installed, under the prefix, from code, and not a kernel package', () => {
      // The ensure door derives the pair's id from the base (ADR-0146 D3); an
      // administrator's Workbench customization moves between environments as it.
      expect(platformReservedMarkersOf({ id: 'com.objectstack.workbench.custom', namespace: 'workbench_custom' }, workbench)).toEqual([]);
      expect(
        platformReservedMarkerRefusal({ id: 'com.objectstack.workbench.custom', namespace: 'workbench_custom' }, workbench),
      ).toBeUndefined();
    });

    it("its namespace and scope are judged like any other's", () => {
      expect(platformReservedMarkersOf({ id: 'com.objectstack.workbench.custom', namespace: 'sys', scope: 'system' }, workbench)).toEqual([
        { marker: 'namespace', value: 'sys' },
        { marker: 'scope', value: 'system' },
      ]);
    });

    it('a door with no registry exempts nothing (the publish doors, os doctor)', () => {
      expect(platformReservedMarkersOf({ id: 'com.objectstack.workbench.custom', namespace: 'workbench_custom' })).toEqual([
        { marker: 'id', value: 'com.objectstack.workbench.custom' },
      ]);
    });

    it('a base the registry does not hold is no exemption', () => {
      expect(platformReservedMarkersOf({ id: 'com.objectstack.nowhere.custom' }, workbench)).toEqual([
        { marker: 'id', value: 'com.objectstack.nowhere.custom' },
      ]);
    });

    it("'com.objectstack.custom' is refused: its base 'com.objectstack' is not under the prefix", () => {
      const any = registry({ 'com.objectstack': { source: 'code', manifest: { scope: 'project' } } });
      expect(platformReservedMarkersOf({ id: 'com.objectstack.custom' }, any)).toEqual([{ marker: 'id', value: 'com.objectstack.custom' }]);
    });

    it('the pair of an authored base is refused (an author cannot mint the base and then its pair)', () => {
      const authored = registry({ 'com.objectstack.crm': { source: 'authored', manifest: { scope: 'project' } } });
      expect(platformReservedMarkersOf({ id: 'com.objectstack.crm.custom' }, authored)).toEqual([
        { marker: 'id', value: 'com.objectstack.crm.custom' },
      ]);
    });

    for (const scope of ['system', 'cloud']) {
      it(`the pair of a kernel base (scope '${scope}') is refused: the ensure door never pairs one`, () => {
        const kernel = registry({ 'com.objectstack.plugin-auth': { source: 'code', manifest: { scope } } });
        expect(platformReservedMarkersOf({ id: 'com.objectstack.plugin-auth.custom' }, kernel)).toEqual([
          { marker: 'id', value: 'com.objectstack.plugin-auth.custom' },
        ]);
      });
    }

    it('only the derived pair id is exempt: a `.custom`-looking segment elsewhere is not', () => {
      expect(platformReservedMarkersOf({ id: 'com.objectstack.custom-tools' }, workbench)).toEqual([
        { marker: 'id', value: 'com.objectstack.custom-tools' },
      ]);
    });
  });

  it('every marker a manifest declares, in namespace, scope, id order', () => {
    expect(platformReservedMarkersOf({ id: 'com.objectstack.plugin-auth', namespace: 'sys', scope: 'system' })).toEqual([
      { marker: 'namespace', value: 'sys' },
      { marker: 'scope', value: 'system' },
      { marker: 'id', value: 'com.objectstack.plugin-auth' },
    ]);
  });

  it('a non-object, or non-string values, declare none (the schema refuses those)', () => {
    expect(platformReservedMarkersOf(undefined)).toEqual([]);
    expect(platformReservedMarkersOf('sys')).toEqual([]);
    expect(platformReservedMarkersOf({ namespace: 7, id: ['com.objectstack.x'] })).toEqual([]);
  });
});

describe('[#40601] platformReservedMarkerRefusal', () => {
  it('none declared: no refusal', () => {
    expect(platformReservedMarkerRefusal({ id: 'com.acme.crm', namespace: 'crm', scope: 'project' })).toBeUndefined();
  });

  it('names the package, every marker, the remedy, and the door verb', () => {
    const r = platformReservedMarkerRefusal(
      { id: 'com.objectstack.crm', namespace: 'sys' },
      { packageId: 'com.objectstack.crm', action: 'published' },
    )!;
    expect(r.details.marker).toBe('namespace');
    expect(r.details.markers.map((f) => f.marker)).toEqual(['namespace', 'id']);
    expect(r.message).toContain("Package 'com.objectstack.crm'");
    expect(r.message).toContain("`namespace: 'sys'`");
    expect(r.message).toContain("the id 'com.objectstack.crm'");
    expect(r.message).toContain("`scope: 'project'`");
    expect(r.message).toContain('Nothing was published.');
  });

  it("defaults to the manifest's own id and the verb 'installed'", () => {
    const r = platformReservedMarkerRefusal({ id: 'com.acme.x', scope: 'system' })!;
    expect(r.message).toContain("Package 'com.acme.x'");
    expect(r.message).toContain('Nothing was installed.');
  });
});

describe('[#40333] the organization customization package: admitted only where the door says so, with its namespace', () => {
  const ID = 'com.objectstack.organization-customization';
  const PKG = { id: ID, namespace: 'org_customization', scope: 'project' };

  it('is a marker at a door that does not admit it (publish, os doctor, duplicate target, import, install-local)', () => {
    expect(platformReservedMarkersOf(PKG)).toEqual([{ marker: 'id', value: ID }]);
    expect(platformReservedMarkersOf(PKG, { admitOrganizationCustomization: false })).toEqual([{ marker: 'id', value: ID }]);
    const r = platformReservedMarkerRefusal(PKG, { action: 'published' })!;
    expect(r.message).toContain('does not arrive through this door');
    expect(r.message).toContain('POST /api/v1/packages/ensure-organization-customization');
    expect(r.message).toContain('Nothing was published.');
  });

  it('is not a marker at a door that admits it, with the namespace org_customization', () => {
    expect(platformReservedMarkersOf(PKG, { admitOrganizationCustomization: true })).toEqual([]);
    expect(platformReservedMarkerRefusal(PKG, { admitOrganizationCustomization: true })).toBeUndefined();
  });

  it('the id AND the namespace: another namespace, or none, stays refused at an admitting door', () => {
    for (const namespace of ['orgcust', 'organization_customization', undefined]) {
      const manifest = { id: ID, namespace, scope: 'project' };
      expect(platformReservedMarkersOf(manifest, { admitOrganizationCustomization: true }), String(namespace))
        .toEqual([{ marker: 'id', value: ID }]);
      const r = platformReservedMarkerRefusal(manifest, { admitOrganizationCustomization: true })!;
      expect(r.message).toContain("admitted here only with `namespace: 'org_customization'`");
    }
  });

  it('admits no other id under the prefix, and still judges its namespace and scope', () => {
    expect(platformReservedMarkersOf({ id: 'com.objectstack.audit', namespace: 'org_customization' }, { admitOrganizationCustomization: true }))
      .toEqual([{ marker: 'id', value: 'com.objectstack.audit' }]);
    expect(platformReservedMarkersOf({ ...PKG, scope: 'system' }, { admitOrganizationCustomization: true }))
      .toEqual([{ marker: 'scope', value: 'system' }]);
  });

  it('a refusal of another id adds no organization customization sentence', () => {
    const r = platformReservedMarkerRefusal({ id: 'com.objectstack.audit' }, { admitOrganizationCustomization: true })!;
    expect(r.message).not.toContain('organization customization');
  });
});

describe('[#40601] platformReservedMarkerError: the thrown carrier a door below HTTP throws', () => {
  it('carries 400, INVALID_REQUEST, the message and the markers, and is recognised', () => {
    const refusal = platformReservedMarkerRefusal({ id: 'com.acme.x', namespace: 'sys' })!;
    const err = platformReservedMarkerError(refusal);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe(refusal.message);
    expect(err.statusCode).toBe(400);
    expect(err.code).toBe('INVALID_REQUEST');
    expect(err.details).toEqual({ marker: 'namespace', markers: [{ marker: 'namespace', value: 'sys' }] });
    expect(isPlatformReservedMarkerError(err)).toBe(true);
  });

  it('an error that only looks like it is not recognised', () => {
    const lookalike = Object.assign(new Error('x'), { statusCode: 400, code: 'INVALID_REQUEST', details: { marker: 'namespace', markers: [] } });
    expect(isPlatformReservedMarkerError(lookalike)).toBe(false);
    expect(isPlatformReservedMarkerError(undefined)).toBe(false);
    expect(isPlatformReservedMarkerError({ message: 'x' })).toBe(false);
  });
});
