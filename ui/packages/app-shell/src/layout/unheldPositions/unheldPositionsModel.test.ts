// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44221 — which positions the notice lists, and how one person's
 * choice to put it away is kept; objectstack#45875 — which paths are one page.
 */

import { describe, expect, it } from 'vitest';
import type { DelegableScope } from '@object-ui/auth';
import type { ServedPosition } from '../../views/setup/positions/positionsModel';
import {
  openPageOf,
  putAwayKey,
  readPutAway,
  showsNotice,
  unheldPositionsOf,
  writePutAway,
  type PutAwayStorage,
} from './unheldPositionsModel';

const ERP = 'app.example.erp';

function position(name: string, over: Partial<ServedPosition> = {}): ServedPosition {
  return {
    name,
    _packageId: ERP,
    _holderCount: 0,
    permissionSets: [`${name}_set`],
    _grantedPermissionSets: [{ name: `${name}_set`, via: 'position' }],
    ...over,
  };
}

const report = (assignablePositions: string[], over: Partial<DelegableScope> = {}): DelegableScope =>
  ({ isTenantAdmin: true, scopes: [], placeableBusinessUnitIds: [], assignablePositions, ...over }) as DelegableScope;

const namesOf = (positions: ServedPosition[], r: DelegableScope | null) =>
  unheldPositionsOf(positions, ERP, r).map((p) => p.name);

describe('unheldPositionsOf', () => {
  it('lists the app’s positions with no holder, in served order', () => {
    const positions = [position('clerk'), position('manager', { _holderCount: 2 }), position('admin')];
    expect(namesOf(positions, report(['admin', 'clerk', 'manager']))).toEqual(['clerk', 'admin']);
  });

  it('leaves out another package’s position, an anchor and a built-in identity', () => {
    const positions = [
      position('other', { _packageId: 'app.example.crm' }),
      position('own', { _packageId: null }),
      position('everyone'),
      position('platform_admin'),
      position('clerk'),
    ];
    expect(namesOf(positions, report(positions.map((p) => p.name)))).toEqual(['clerk']);
  });

  it('never reads a count the server withheld as nobody', () => {
    expect(namesOf([position('clerk', { _holderCount: null }), position('x', { _holderCount: undefined })], report(['clerk', 'x']))).toEqual([]);
  });

  it('lists only what the server says the caller may assign, and nothing without a report', () => {
    const positions = [position('clerk'), position('admin')];
    expect(namesOf(positions, report(['clerk'], { isTenantAdmin: false }))).toEqual(['clerk']);
    expect(namesOf(positions, report([]))).toEqual([]);
    expect(namesOf(positions, null)).toEqual([]);
  });

  it('leaves out a position whose sets are all out of force, and keeps one that names no set', () => {
    const positions = [
      position('switched_off', { _grantedPermissionSets: [] }),
      position('by_name', { permissionSets: [], _grantedPermissionSets: [] }),
      position('older_server', { _grantedPermissionSets: undefined }),
    ];
    expect(namesOf(positions, report(positions.map((p) => p.name)))).toEqual(['by_name', 'older_server']);
  });
});

describe('putting the notice away', () => {
  const memory = (): PutAwayStorage & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  };
  const scope = { userId: 'u_1', organizationId: 'org_1', packageId: ERP };

  it('hides the positions put away, and shows again for one added later', () => {
    const storage = memory();
    writePutAway(storage, scope, ['clerk', 'admin']);
    expect(showsNotice([position('clerk')], readPutAway(storage, scope))).toBe(false);
    expect(showsNotice([position('clerk'), position('auditor')], readPutAway(storage, scope))).toBe(true);
    writePutAway(storage, scope, ['auditor']);
    expect(readPutAway(storage, scope)).toEqual(['clerk', 'admin', 'auditor']);
  });

  it('keeps the choice to one person, organization and app', () => {
    const keys = [
      scope,
      { ...scope, userId: 'u_2' },
      { ...scope, organizationId: 'org_2' },
      { ...scope, organizationId: null },
      { ...scope, packageId: 'app.example.crm' },
    ].map(putAwayKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('answers none where the storage is missing, refuses or holds something else', () => {
    expect(readPutAway(undefined, scope)).toEqual([]);
    const broken = memory();
    broken.data.set(putAwayKey(scope), '{not json');
    expect(readPutAway(broken, scope)).toEqual([]);
    const refusing: PutAwayStorage = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
    };
    expect(readPutAway(refusing, scope)).toEqual([]);
    expect(() => writePutAway(refusing, scope, ['clerk'])).not.toThrow();
  });
});

describe('openPageOf', () => {
  it.each([
    ['another view of the list', '/apps/erp/item', '/apps/erp/item/view/open_items'],
    ['two views of the list', '/apps/erp/item/view/all', '/apps/erp/item/view/open_items/'],
    ['another page of the record', '/apps/erp/item/record/r1', '/apps/erp/item/record/r1/page/stock'],
    ['another inbox tab', '/apps/erp/inbox', '/apps/erp/inbox/approvals'],
    ['the app under its other address', '/apps/erp/item', '/apps/app.example.erp/item'],
  ])('%s is the same page', (_what, a, b) => {
    expect(openPageOf(b)).toBe(openPageOf(a));
  });

  it('every other path is another page', () => {
    const paths = ['', '/item', '/order', '/item/record/r1', '/item/record/r2', '/item/record/r1/edit', '/item/new', '/dashboard/sales', '/dashboard/stock', '/inbox'];
    expect(new Set(paths.map((p) => openPageOf(`/apps/erp${p}`))).size).toBe(paths.length);
  });
});
