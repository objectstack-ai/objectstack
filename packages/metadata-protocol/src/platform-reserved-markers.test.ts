// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] The one predicate every door asks: which platform-reserved markers a
 * manifest declares, and the refusal that names them.
 */

import { describe, it, expect } from 'vitest';
import { platformReservedMarkerRefusal, platformReservedMarkersOf } from './platform-reserved-markers.js';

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

  it("a platform base's paired customization id is not a marker; its namespace and scope still are", () => {
    // The ensure door derives the pair's id from the base (ADR-0146 D3); an
    // administrator's Workbench customization moves between environments as it.
    expect(platformReservedMarkersOf({ id: 'com.objectstack.workbench.custom', namespace: 'workbench_custom' })).toEqual([]);
    expect(platformReservedMarkersOf({ id: 'com.objectstack.workbench.custom', namespace: 'sys', scope: 'system' })).toEqual([
      { marker: 'namespace', value: 'sys' },
      { marker: 'scope', value: 'system' },
    ]);
    // Only the derived pair id is exempt: a `.custom`-looking segment elsewhere is not.
    expect(platformReservedMarkersOf({ id: 'com.objectstack.custom-tools' })).toEqual([{ marker: 'id', value: 'com.objectstack.custom-tools' }]);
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
