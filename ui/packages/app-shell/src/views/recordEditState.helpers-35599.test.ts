/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page edit state's pure pieces (objectstack#35599): the item-5
 * decision (can one batch carry the tables), and ruling A's client half (a
 * locked record's detail children draw no write actions).
 */

import { describe, it, expect } from 'vitest';
import { controlledByParentOwnerMayEdit, controlledByParentWriteRequiresMasterRead } from '@objectstack/spec/data';
import {
  bodyTablesSaveTogether,
  isMasterDetailChild,
  withDetailWritesWithheld,
  withReadOnlyMasterDetails,
} from './recordEditState';

describe('bodyTablesSaveTogether — item 5: the batch is a bulk surface', () => {
  const ids = new Set(['order_line.order']);
  const all = { apiMethods: ['get', 'list', 'create', 'update', 'delete', 'bulk'] };
  const noBulk = { apiMethods: ['get', 'list', 'create', 'update', 'delete'] };

  it('objects that declare no restriction save together', () => {
    expect(bodyTablesSaveTogether({}, [{ name: 'order_line' }], ids)).toBe(true);
    expect(bodyTablesSaveTogether({ enable: all }, [{ name: 'order_line', enable: all }], ids)).toBe(true);
  });

  it('a child without bulk, or the record without bulk, keeps the tables read-only', () => {
    expect(bodyTablesSaveTogether({ enable: all }, [{ name: 'order_line', enable: noBulk }], ids)).toBe(false);
    expect(bodyTablesSaveTogether({ enable: noBulk }, [{ name: 'order_line', enable: all }], ids)).toBe(false);
    expect(
      bodyTablesSaveTogether({}, [{ name: 'order_line', enable: { apiMethods: ['get', 'list', 'create', 'update', 'bulk'] } }], ids),
    ).toBe(false);
  });

  it('no body tables → nothing to save together', () => {
    expect(bodyTablesSaveTogether({}, [], new Set())).toBe(false);
  });
});

describe('ruling A client half — a locked record\'s detail children draw no write actions', () => {
  const objects = [
    { name: 'order_line', fields: { order: { type: 'master_detail', reference: 'order' } } },
    { name: 'order_note', fields: { order: { type: 'lookup', reference: 'order' } } },
  ];

  it('isMasterDetailChild reads the child\'s own field', () => {
    expect(isMasterDetailChild(objects, 'order', 'order_line', 'order')).toBe(true);
    expect(isMasterDetailChild(objects, 'order', 'order_note', 'order')).toBe(false);
    expect(isMasterDetailChild(objects, 'account', 'order_line', 'order')).toBe(false);
  });

  it('strips New / Edit / Delete for a detail child only; a lookup child keeps them (CONTROL)', () => {
    const handlers = { onCreate: () => {}, onEdit: () => {}, onDelete: () => {}, onView: () => {} };
    const bridge = { resolve: () => handlers } as any;
    const served = withDetailWritesWithheld(bridge, (child, fk) => isMasterDetailChild(objects, 'order', child, fk));
    const detail = served.resolve({ objectName: 'order_line', relationshipField: 'order' } as any);
    expect(Object.keys(detail).sort()).toEqual(['onView']);
    const lookup = served.resolve({ objectName: 'order_note', relationshipField: 'order' } as any);
    expect(Object.keys(lookup).sort()).toEqual(['onCreate', 'onDelete', 'onEdit', 'onView']);
  });
});

describe('objectstack#47355 — the details of a record its reader may not edit', () => {
  const line = (extra: Record<string, unknown> = {}) => ({
    name: 'order_line', sharingModel: 'controlled_by_parent', fields: { order: { type: 'master_detail', reference: 'order' } }, ...extra,
  });
  const all = { onCreate: () => {}, onImport: () => {}, onEdit: () => {}, onDelete: () => {}, onView: () => {}, onRowAction: () => {}, onToolbarAction: () => {} };
  const bridge = { resolve: () => all } as any;
  const kept = (child: { name: string }, pressedRecord?: unknown) => Object.keys(
    withReadOnlyMasterDetails(bridge, [child], 'order', 'o1').resolve({ objectName: child.name, relationshipField: 'order', pressedRecord } as any),
  ).sort();
  const untouched = Object.keys(all).sort();

  it('a detail written by the right to its master offers no New, Import, Add, Edit or Delete', () => {
    const withheld = ['addWithheld', 'onRowAction', 'onToolbarAction', 'onView', 'rowEditWithheld'];
    expect(kept(line())).toEqual(withheld);
    expect(kept(line({ sharingModel: undefined, security: { sharingModel: 'controlled_by_parent' } }))).toEqual(withheld);
  });

  it('a child written by rights of its own keeps everything (CONTROL)', () => {
    expect(kept(line({ sharingModel: 'private' }))).toEqual(untouched);
    expect(kept(line({ sharingModel: undefined }))).toEqual(untouched);
    expect(kept(line({ fields: { order: { type: 'lookup', reference: 'order' } } }))).toEqual(untouched);
  });

  it("keeps what the object's own opt-ins admit, read as the spec reads them", () => {
    const byRead = line({ sharing: { controlledByParent: { writeRequiresMasterRead: true } } });
    const byOwner = line({ sharing: { controlledByParent: { ownerMayEdit: true } } });
    expect([controlledByParentWriteRequiresMasterRead(byRead), controlledByParentOwnerMayEdit(byOwner)]).toEqual([true, true]);
    expect(kept(byRead)).toEqual(untouched);
    expect(kept(byOwner)).toEqual(['addWithheld', 'onEdit', 'onRowAction', 'onToolbarAction', 'onView']);
  });

  it('a list bound to a record of its own hangs under that one', () => {
    expect(kept(line(), { objectName: 'order', recordId: 'o2' })).toEqual(untouched);
    expect(kept(line(), { objectName: 'order', recordId: 'o1' })).not.toContain('onCreate');
  });
});
