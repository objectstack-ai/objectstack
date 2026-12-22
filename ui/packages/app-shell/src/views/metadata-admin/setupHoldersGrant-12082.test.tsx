// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's holders sections read the affordance-to-grant map (objectui#12082,
 * the census's last four `unmapped` write sites).
 *
 * A permission set's holders (`AssignedUsersSection`) and a position's holders
 * (`PositionHoldersSection`) each offered Add and a per-row Remove to whoever
 * reached the page, and read no grant. Reaching the page is not the grant: the
 * Setup app asks `setup.access`, and a caller can hold it while the server
 * refuses their write of an assignment row at its object CRUD step, so that
 * caller was offered writes the server refuses. Now each write reads its row,
 * asked of the object it writes:
 *
 *  - Add (a junction row created): `relatedNew`, the create grant;
 *  - Remove (a junction row deleted): `relatedRowDelete`, the delete grant.
 *
 * objectstack#43085 — the permission set's section has since dropped Add: a
 * new grant needs an end date and a reason, which only Setup's Usage tab asks
 * for. So it offers no Add and no picker under any grant, its Remove still
 * follows the delete grant, and its empty state never says to click Add. The
 * position's section is unchanged.
 *
 * Real subjects: both sections under the REAL `MePermissionsProvider` holding
 * the caller's `/me/permissions` answer. The adapter and the metadata store
 * are fixtures; the picker stands in as a marker so its mount can be read.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MePermissionsProvider, type MePermissionsResponse, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
  useMetadata: () => metadataStore,
}));
// The picker stands in as a marker, rendered whenever it is mounted (open or not).
vi.mock('@object-ui/fields', async (importOriginal) => {
  const { createElement } = await import('react');
  return {
    ...(await importOriginal<typeof import('@object-ui/fields')>()),
    RecordPickerDialog: () => createElement('div', { 'data-testid': 'record-picker' }),
  };
});
// The sections' locale, so the empty state is read in both of its languages.
let localeFixture: 'en-US' | 'zh-CN' = 'en-US';
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => localeFixture,
}));

import { AssignedUsersSection } from './AssignedUsersSection';
import { PositionHoldersSection } from './PositionHoldersSection';

const GRANT_OBJECT = 'sys_user_permission_set';
const HOLDING_OBJECT = 'sys_user_position';

const data: Record<string, Array<Record<string, string>>> = {
  [GRANT_OBJECT]: [{ id: 'grant_1', permission_set: 'showcase_contributor', user_id: 'u_direct' }],
  [HOLDING_OBJECT]: [{ id: 'up_1', user_id: 'u_held', position: 'auditor' }],
  sys_user: [
    { id: 'u_direct', name: 'Direct Dana', email: 'dana@example.com' },
    { id: 'u_held', name: 'Held Henry', email: 'henry@example.com' },
  ],
};

const adapter = {
  find: vi.fn(async (object: string, query: { $filter?: Record<string, unknown> } | undefined) => {
    const filter = query?.$filter ?? {};
    return {
      data: (data[object] ?? []).filter((row) =>
        Object.entries(filter).every(([k, v]) =>
          v && typeof v === 'object' && Array.isArray((v as { $in?: unknown[] }).$in)
            ? (v as { $in: unknown[] }).$in.includes(row[k])
            : row[k] === v,
        ),
      ),
    };
  }),
  create: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
};

/** The registry: both assignment objects as objectstack registers them (`system-data`, full CRUD by default). */
const metadataStore = {
  objects: [
    { name: GRANT_OBJECT, label: 'User Permission Set', managedBy: 'system-data' },
    { name: HOLDING_OBJECT, label: 'User Position', managedBy: 'system-data' },
  ],
  ensureType: vi.fn(async () => []),
};

/** The grant shapes on one assignment object, as `/me/permissions` carries them. */
const SHAPE = {
  readOnly: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  createAndDelete: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: true },
  createOnly: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: false },
  deleteOnly: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: true },
  full: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
} as const;

function answer(objects: MePermissionsAuthenticatedResponse['objects']): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u-admin',
    tenantId: null,
    positions: ['member'],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: ['member'],
    objects,
    fields: {},
  } as MePermissionsAuthenticatedResponse;
}

/** A super-user wildcard, as the organization administrator set carries one. */
const WILDCARD = {
  allowRead: true,
  allowCreate: true,
  allowEdit: true,
  allowDelete: true,
  viewAllRecords: true,
  modifyAllRecords: true,
};

/**
 * An organization administrator's answer, the shape objectstack ships
 * (`organization_admin` and `organization_admin_no_bypass`; that repo's pin
 * `organization_admin creates and removes assignment rows, never edits them —
 * both variants`): a super-user wildcard beside the explicit entries its set
 * names for both assignment objects, which create and delete and never edit.
 * The explicit entry is the set's whole answer for the object, on the server's
 * evaluator and in the map it hands the client alike. What it may create or
 * remove is bounded on the server by the delegated-administration gate, which
 * the client does not draw.
 */
const ORG_ADMIN = answer({
  '*': WILDCARD,
  [GRANT_OBJECT]: SHAPE.createAndDelete,
  [HOLDING_OBJECT]: SHAPE.createAndDelete,
} as MePermissionsAuthenticatedResponse['objects']);

/**
 * CONTROL: the same wildcard beside explicit entries with neither create nor
 * delete. The explicit entry still governs, so the wildcard opens nothing.
 */
const WILDCARD_BESIDE_READ_ONLY = answer({
  '*': WILDCARD,
  [GRANT_OBJECT]: SHAPE.readOnly,
  [HOLDING_OBJECT]: SHAPE.readOnly,
} as MePermissionsAuthenticatedResponse['objects']);

const SECTIONS = [
  {
    name: 'AssignedUsersSection',
    object: GRANT_OBJECT,
    holder: 'Direct Dana',
    add: 'Add user',
    /** objectstack#43085 — no Add under any grant (module doc). */
    offersAdd: false,
    element: <AssignedUsersSection permissionSetName="showcase_contributor" />,
  },
  {
    name: 'PositionHoldersSection',
    object: HOLDING_OBJECT,
    holder: 'Held Henry',
    add: 'Add holder',
    offersAdd: true,
    element: <PositionHoldersSection name="auditor" />,
  },
] as const;

type Section = (typeof SECTIONS)[number];

/** Mounts a section and waits for its holder to list. `perms` null is the no-provider host. */
async function mount(section: Section, perms: MePermissionsResponse | null) {
  render(perms ? <MePermissionsProvider initialPermissions={perms}>{section.element}</MePermissionsProvider> : section.element);
  await waitFor(() => expect(screen.getByText(section.holder)).toBeInTheDocument());
}

/** What the section offers: its Add button, the picker that Add feeds, and its rows' Remove. */
const offered = (section: Section) => ({
  add: !!screen.queryByRole('button', { name: section.add }),
  picker: !!screen.queryByTestId('record-picker'),
  remove: screen.queryAllByRole('button', { name: 'Remove' }).length > 0,
});

/** What a section offers under a grant that opens `add` / `remove`: Add only where the section has one. */
const expectedOf = (section: Section, open: { add: boolean; picker: boolean; remove: boolean }) =>
  section.offersAdd ? open : { ...open, add: false, picker: false };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localeFixture = 'en-US';
});

describe.each(SECTIONS)("Setup's $name reads relatedNew / relatedRowDelete on its assignment object (objectui#12082)", (section) => {
  it('an organization administrator — create and delete, never edit, on the assignment object beside a super-user wildcard — sees the holders and is offered Remove, and Add where the section has one', async () => {
    await mount(section, ORG_ADMIN);
    expect(offered(section)).toEqual(expectedOf(section, { add: true, picker: true, remove: true }));
  });

  it('CONTROL — a holder whose explicit entry grants neither create nor delete is offered neither, a super-user wildcard beside it or not', async () => {
    await mount(section, WILDCARD_BESIDE_READ_ONLY);
    expect(offered(section)).toEqual({ add: false, picker: false, remove: false });
  });

  it.each([
    ['read-only', SHAPE.readOnly, { add: false, picker: false, remove: false }],
    ['create-only', SHAPE.createOnly, { add: true, picker: true, remove: false }],
    ['delete-only', SHAPE.deleteOnly, { add: false, picker: false, remove: true }],
    ['full', SHAPE.full, { add: true, picker: true, remove: true }],
  ] as const)('under a %s grant on the assignment object, Add follows create and Remove follows delete', async (_shape, bits, expected) => {
    await mount(section, answer({ [section.object]: bits }));
    expect(offered(section)).toEqual(expectedOf(section, expected));
  });

  it('an effective operation set without create or delete closes both, whatever the grant', async () => {
    await mount(section, answer({ [section.object]: { ...SHAPE.full, apiOperations: ['get', 'list'] } }));
    expect(offered(section)).toEqual({ add: false, picker: false, remove: false });
  });

  it('CONTROL — with no permission provider both are offered, as before', async () => {
    await mount(section, null);
    expect(offered(section)).toEqual(expectedOf(section, { add: true, picker: true, remove: true }));
  });
});

/**
 * A permission set nobody holds. The empty state says so under every grant,
 * and never tells the reader to click Add: the section has no Add
 * (objectstack#43085), so the sentence would name a button that is not there.
 *
 * The two grants flip create and delete in opposite directions, so a gate that
 * still read the create grant reads red in one of them.
 */
const EMPTY_STATE = [
  { locale: 'en-US', statement: /No users assigned yet/, add: 'Add user' },
  { locale: 'zh-CN', statement: /还没有分配任何用户/, add: '添加用户' },
] as const;

describe.each(EMPTY_STATE)("AssignedUsersSection's empty state never names Add, in $locale (objectui#12082, objectstack#43085)", ({ locale, statement, add }) => {
  /** Mounts a set with no holders and returns its empty state, found by its first sentence. */
  async function mountUnheld(perms: MePermissionsResponse) {
    localeFixture = locale;
    render(
      <MePermissionsProvider initialPermissions={perms}>
        <AssignedUsersSection permissionSetName="unheld_set" />
      </MePermissionsProvider>,
    );
    return screen.findByText(statement);
  }

  it.each([
    ['closed', SHAPE.deleteOnly],
    ['open', SHAPE.createOnly],
  ] as const)('with the create grant %s, it says nobody is assigned and does not say to click Add', async (_state, bits) => {
    const empty = await mountUnheld(answer({ [GRANT_OBJECT]: bits }));
    expect(screen.queryByRole('button', { name: add })).toBeNull();
    expect(empty.textContent).not.toContain(add);
  });
});
