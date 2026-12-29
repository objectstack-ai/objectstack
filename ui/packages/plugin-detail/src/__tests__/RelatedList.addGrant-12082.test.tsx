/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * A related list's Add existing reads the affordance-to-grant map
 * (objectui#12082, the census backlog's leg B).
 *
 * The Add button (`add`, the picker) read no grant: it showed to every caller,
 * and the write it ends in went to the server regardless. Measured where that
 * write goes, it is one of two, and each is a row the map already has, asked
 * of the object the write goes to:
 *
 *  - with a `linkField`, a link row of the list's own object (the junction) is
 *    created — `relatedNew`, the create grant on the list's object;
 *  - without one, the picked record is re-parented — `relatedRowEdit`, the
 *    update grant on the picked object.
 *
 * Real subject: `RelatedList`, under the REAL `MePermissionsProvider` holding
 * the caller's `/me/permissions` answer. Sibling pin for the list's fallback
 * remove: `RecordRelatedListRenderer.removeGrant-12082.test.tsx`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import * as React from 'react';
import { MePermissionsProvider, type MePermissionsResponse, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RecordContextProvider } from '@object-ui/react';
import { RelatedList } from '../RelatedList';

const JUNCTION = 'sys_user_permission_set';
const PICKED = 'sys_permission_set';
const CHILD = 'crm_contact';

/** The four grant shapes of the map's enumeration pin. */
const SHAPE = {
  createOnly: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: false },
  editOnly: { allowRead: true, allowCreate: false, allowEdit: true, allowDelete: false },
  readOnly: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  full: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
} as const;

function answer(objects: Record<string, Record<string, unknown>>): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u-pin',
    tenantId: null,
    positions: ['member'],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: ['member'],
    objects,
    fields: {},
  } as MePermissionsAuthenticatedResponse;
}

/**
 * The legacy raw-URL branch is not taken (a `dataSource` is passed), but the
 * stub keeps any stray request hermetic, as `RelatedList.addGateDataSource`
 * does.
 */
let originalFetch: typeof globalThis.fetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async () => ({ json: async () => [] }) as any) as any;
});
afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

/** An authored label, so the button has a name with no i18n provider mounted. */
const ADD_LABEL = 'Grant permission set';
const queryAdd = () => screen.queryByRole('button', { name: ADD_LABEL });

const JUNCTION_ADD = { picker: { object: PICKED, labelField: 'label' }, linkField: 'permission_set_id', label: ADD_LABEL };
const REPARENT_ADD = { picker: { object: CHILD, labelField: 'name' }, label: ADD_LABEL };

function makeDS() {
  return {
    // The picker's add is one transactional batch (objectstack#35601); a source without it offers no picker.
    batchTransaction: vi.fn(async () => ({ results: [] })),
    find: vi.fn(async () => [{ id: 'row_1', permission_set_id: 'ps_1' }]),
    getObjectSchema: vi.fn(async (name: string) => ({ name, fields: {} })),
    create: vi.fn(async (_o: string, data: any) => data),
    update: vi.fn(async () => ({})),
  };
}

/** Mounts the list and lets its schema read settle (the row fetch waits on it). */
async function mountList(perms: MePermissionsResponse | null, add: Record<string, unknown>) {
  const ds = makeDS();
  const list = (
    <RelatedList
      title="Related"
      type="table"
      api={JUNCTION}
      objectName={JUNCTION}
      referenceField="user_id"
      parentId="u_1"
      columns={[{ accessorKey: 'permission_set_id', header: 'Permission Set' }]}
      dataSource={ds as any}
      add={add as any}
    />
  );
  render(perms ? <MePermissionsProvider initialPermissions={perms}>{list}</MePermissionsProvider> : list);
  await waitFor(() => expect(screen.getByText('Related')).toBeInTheDocument());
  // The rows are fetched once the list's schema has settled, so a fetch is the
  // signal the schema the verdict reads has landed.
  await waitFor(() => expect(ds.find).toHaveBeenCalled());
  return ds;
}

describe("a related list's Add existing reads relatedNew when it creates a link row (objectui#12082)", () => {
  it.each([
    ['create-only', SHAPE.createOnly, true],
    ['edit-only', SHAPE.editOnly, false],
    ['read-only', SHAPE.readOnly, false],
    ['full', SHAPE.full, true],
  ] as const)('under a %s grant on the junction the Add button shows exactly when create is held', async (_s, bits, shown) => {
    // The picked object's grant is not this write's: read-only here.
    await mountList(answer({ [JUNCTION]: bits, [PICKED]: SHAPE.readOnly }), JUNCTION_ADD);
    expect(!!queryAdd()).toBe(shown);
  });

  it('an effective operation set without create on the junction closes it, whatever the grant', async () => {
    await mountList(answer({ [JUNCTION]: { ...SHAPE.full, apiOperations: ['get', 'list', 'delete'] } }), JUNCTION_ADD);
    expect(queryAdd()).toBeNull();
  });

  it('CONTROL — with no permission provider the Add button shows, as before', async () => {
    await mountList(null, JUNCTION_ADD);
    expect(queryAdd()).not.toBeNull();
  });
});

describe("a related list's Add existing reads relatedRowEdit when it re-parents the picked record (objectui#12082)", () => {
  it.each([
    ['create-only', SHAPE.createOnly, false],
    ['edit-only', SHAPE.editOnly, true],
    ['read-only', SHAPE.readOnly, false],
    ['full', SHAPE.full, true],
  ] as const)('under a %s grant on the picked object the Add button shows exactly when update is held', async (_s, bits, shown) => {
    // The list's own object is fully granted: the write goes to the picked one.
    await mountList(answer({ [JUNCTION]: SHAPE.full, [CHILD]: bits }), REPARENT_ADD);
    expect(!!queryAdd()).toBe(shown);
  });
});

/**
 * objectstack#40378 — the pick is sent as ONE cross-object `POST /batch`, which
 * the server gates as `bulk ∧ <the op>` on every object it writes. The grant
 * rows above ask the op's half of the effective operation set; the `bulk`
 * half is asked of the same object, from the same `/me/permissions` set.
 */
describe("a related list's Add existing asks the batch's bulk of the object it writes (objectstack#40378)", () => {
  const WITHOUT_BULK = ['get', 'list', 'create', 'update', 'delete'];
  const WITH_BULK = [...WITHOUT_BULK, 'bulk'];

  it('junction link: an operation set serving create but not bulk on the junction withholds Add', async () => {
    await mountList(answer({ [JUNCTION]: { ...SHAPE.full, apiOperations: WITHOUT_BULK } }), JUNCTION_ADD);
    expect(queryAdd()).toBeNull();
  });

  it('re-parent: an operation set serving update but not bulk on the picked object withholds Add', async () => {
    await mountList(answer({ [JUNCTION]: SHAPE.full, [CHILD]: { ...SHAPE.full, apiOperations: WITHOUT_BULK } }), REPARENT_ADD);
    expect(queryAdd()).toBeNull();
  });

  it("re-parent: bulk refused on an object the write does not touch leaves Add offered", async () => {
    await mountList(answer({ [JUNCTION]: { ...SHAPE.full, apiOperations: WITHOUT_BULK }, [CHILD]: SHAPE.full }), REPARENT_ADD);
    expect(queryAdd()).not.toBeNull();
  });

  it.each([
    ['junction link', JUNCTION_ADD, { [JUNCTION]: { ...SHAPE.full, apiOperations: WITH_BULK } }],
    ['re-parent', REPARENT_ADD, { [JUNCTION]: SHAPE.full, [CHILD]: { ...SHAPE.full, apiOperations: WITH_BULK } }],
  ] as const)('CONTROL — %s: an operation set that serves bulk keeps Add offered', async (_l, add, objects) => {
    await mountList(answer(objects as Record<string, Record<string, unknown>>), add);
    expect(queryAdd()).not.toBeNull();
  });
});

/**
 * objectstack#45599 — a link row is a child created under the page's record, so
 * Add reads the child's `userActions.create.visibleWhen` against that record,
 * as the list's New does.
 */
describe("a related list's Add existing reads the child's create.visibleWhen against the parent (objectstack#45599)", () => {
  const NOT_CLOSED = "record.stage != 'closed'";

  async function mountUnder(parent: Record<string, unknown> | undefined | 'no context', add: Record<string, unknown>, visibleWhen: unknown = NOT_CLOSED) {
    const ds = { ...makeDS(), getObjectSchema: vi.fn(async (name: string) => ({ name, fields: {}, userActions: { create: { visibleWhen } } })) };
    const list = (
      <RelatedList title="Related" type="table" api={JUNCTION} objectName={JUNCTION} referenceField="user_id" parentId="u_1"
        columns={[{ accessorKey: 'permission_set_id', header: 'Permission Set' }]} dataSource={ds as any} add={add as any} />
    );
    render(parent === 'no context' ? list : (
      <RecordContextProvider objectName="deal" recordId="u_1" data={parent} dataSource={ds as any}>{list}</RecordContextProvider>
    ));
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
  }

  it.each([
    ['false for the parent', { stage: 'closed' }, NOT_CLOSED, false],
    ['true for the parent', { stage: 'open' }, NOT_CLOSED, true],
    ['the parent is not read yet: judged as New judges it, closed', undefined, NOT_CLOSED, false],
    ['a written false', { stage: 'open' }, false, false],
    ['none declared', { stage: 'closed' }, undefined, true],
  ] as const)('%s', async (_label, parent, visibleWhen, shown) => {
    await mountUnder(parent, JUNCTION_ADD, visibleWhen ?? null);
    await waitFor(() => expect(!!queryAdd()).toBe(shown));
  });

  it('CONTROL — with no record in context Add is offered as before', async () => {
    await mountUnder('no context', JUNCTION_ADD);
    expect(queryAdd()).not.toBeNull();
  });

  it('CONTROL — a re-parent is an edit of the picked record, not a create', async () => {
    await mountUnder({ stage: 'closed' }, REPARENT_ADD);
    expect(queryAdd()).not.toBeNull();
  });
});
