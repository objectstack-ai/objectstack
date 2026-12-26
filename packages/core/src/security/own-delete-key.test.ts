// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2] `allowDeleteOwn` through the readers of a person's effective
 * object permissions: the map the Console and `/auth/me/permissions` read, the
 * object writes no person makes, and the customer's change to an app's set.
 */

import { describe, expect, it } from 'vitest';
import { buildEffectiveObjectPermissions } from './effective-object-permissions.js';
import { derivePermissionSetAdjustment } from './permission-set-adjustment-diff.js';

const own = { allowRead: true, allowDeleteOwn: true };

describe('the effective map', () => {
  const SCHEMAS: Record<string, any> = {
    note: { name: 'note' },
    other: { name: 'other' },
    sys_automation_run: { name: 'sys_automation_run', managedBy: 'engine-owned' },
  };
  const source = { allSchemas: () => Object.values(SCHEMAS), schemaOf: (n: string) => SCHEMAS[n] };

  it('says the person may delete their own records, and still not that they may delete records', () => {
    const map: any = buildEffectiveObjectPermissions([{ objects: { note: { ...own, allowDelete: false } } }], source);
    expect(map.note).toMatchObject({ allowDeleteOwn: true, allowDelete: false });
  });

  it('a stored \'*\' entry that carries the key spreads it to no object', () => {
    const map: any = buildEffectiveObjectPermissions([{ objects: { '*': { ...own, allowEdit: true } } }], source);
    expect(map.note).toMatchObject({ allowRead: true, allowEdit: true });
    for (const object of ['note', 'other', '*']) expect(map[object]?.allowDeleteOwn === true, object).toBe(false);
  });

  it('an object whose deletes the platform refuses does not offer it', () => {
    const map: any = buildEffectiveObjectPermissions([{ objects: { sys_automation_run: own } }], source);
    expect(map.sys_automation_run.allowDeleteOwn === true).toBe(false);
  });
});

describe('a customer\'s change to an app\'s set', () => {
  const app = { name: 'crm_user', label: 'User', objects: { note: { allowRead: true }, own_note: { ...own } } };
  const derive = (objects: Record<string, unknown>) =>
    derivePermissionSetAdjustment({ name: app.name, app, inForce: app, edited: { objects } } as never);

  it('adding the key is a widening, stored as its one cell', () => {
    const out = derive({ note: { ...own }, own_note: { ...own } });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.derivation.cells).toEqual({ objects: { note: { allowDeleteOwn: true } } });
    expect(out.derivation.widened.length).toBe(1);
  });

  it('taking it away is stored and narrows', () => {
    const out = derive({ note: { allowRead: true }, own_note: { allowRead: true } });
    expect(out.ok && out.derivation.cells).toEqual({ objects: { own_note: { allowDeleteOwn: false } } });
    expect(out.ok && out.derivation.widened).toEqual([]);
  });

  it('on \'*\' it is refused, and so is keeping it with read unticked', () => {
    expect(derive({ ...app.objects, '*': { ...own } })).toMatchObject({ ok: false, refusal: { path: 'objects.*.allowDeleteOwn' } });
    const unread = derive({ note: { allowRead: true }, own_note: { allowDeleteOwn: true } });
    expect(unread.ok).toBe(false);
    expect(JSON.stringify(unread)).toMatch(/delete of own records stays ticked/);
  });
});
