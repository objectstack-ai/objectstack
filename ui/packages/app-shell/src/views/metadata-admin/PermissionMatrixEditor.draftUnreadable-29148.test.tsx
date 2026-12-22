// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#29148 — the permission matrix's PACKAGE door takes a pending
 * draft the server refuses to read (`403 PERMISSION_DENIED`) for what it is,
 * never for "no draft". It installs no matrix over it: the published set is
 * not offered to edit, the refusal strip says why with the server's sentence
 * behind Details, and the autosave sends nothing, so the draft keeps every
 * change it holds. Both presentations: the routed page and the Studio Access
 * pillar's (`studio`).
 *
 * The client double refuses the draft read as the metadata client throws a
 * refused read (an `Error` carrying `status` and `code`), and resolves `null`
 * for no draft (the client's reading of a 404).
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic import of these modules: their first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@objectstack/spec/kernel';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { t, tFormat } from './i18n';

const PUBLISHED = {
  name: 'sales_perms',
  label: 'Sales',
  objects: { a_account: { allowRead: true, allowCreate: true } },
  fields: {},
};
const LAYERED = { effective: PUBLISHED, code: null, overlay: null, overlayScope: null };
const GATE_REFUSAL = "You do not have permission to read the pending draft of 'sales_perms'.";

interface Server {
  /** The read refuses the pending draft as the read gate does. */
  refused: boolean;
  draftReads: unknown[][];
  savedOpts: Array<Record<string, unknown> | undefined>;
  /** objectstack#41348 — the load's draft read fails (a 5xx); the reads after it answer. */
  failFirstRead?: boolean;
  /** objectstack#41348 — the draft pending at the package: what the reads after the first serve. */
  pending?: Record<string, unknown> | null;
  /** objectstack#41348 — the layers' `draft` key: omitted when `undefined`. */
  layersDraft?: Record<string, unknown> | null;
}
const UPSTREAM = 'The metadata service is unavailable.';

// `withPreviewDrafts` answers the client itself, not a promise (objectstack#26840).
type FakeClient = Record<string, (...args: never[]) => unknown>;

function makeClient(server: Server): FakeClient {
  return {
    layered: async () => (server.layersDraft === undefined ? LAYERED : { ...LAYERED, draft: server.layersDraft }),
    getDraft: async (...args: unknown[]) => {
      server.draftReads.push(args);
      if (server.failFirstRead && server.draftReads.length === 1) {
        throw Object.assign(new Error(UPSTREAM), { status: 502 });
      }
      if (server.pending) {
        return { type: 'permission', name: 'sales_perms', item: server.pending, version: 'hmac-sha256:pending' };
      }
      if (server.refused) {
        throw Object.assign(new Error(GATE_REFUSAL), {
          status: 403,
          code: 'PERMISSION_DENIED',
          body: { success: false, error: { code: 'PERMISSION_DENIED', message: GATE_REFUSAL } },
        });
      }
      return null;
    },
    withPreviewDrafts() {
      return this;
    },
    list: async (type: string) => (type === 'object' ? [{ item: { name: 'a_account' } }] : type === 'permission' ? [PUBLISHED] : []),
    get: async () => null,
    save: async (_type: string, _name: string, payload: Record<string, unknown>, saveOpts?: Record<string, unknown>) => {
      server.savedOpts.push(saveOpts);
      return { success: true, version: 'hmac-sha256:receipt', state: 'draft', payload };
    },
  };
}

let clientImpl: FakeClient;

vi.mock('./useMetadata', () => ({
  useMetadataClient: () => clientImpl,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: true }],
  }),
}));

vi.mock('./AssignedUsersSection', () => ({ AssignedUsersSection: () => null }));

import { PermissionMatrixEditPage, type PermissionStudioHeaderParts } from './PermissionMatrixEditor';

afterEach(cleanup);

const AUTOSAVE = { timeout: 4000 };

function renderDoor({ studio = false }: { studio?: boolean } = {}) {
  return render(
    <MemoryRouter>
      <PermissionMatrixEditPage
        type="permission"
        name="sales_perms"
        packageId="app.a"
        {...(studio ? { studio: { tab: 'objects' as const, onTabChange: () => {} } } : {})}
      />
    </MemoryRouter>,
  );
}

/** Longer than the autosave's debounce, so a save that was going to leave has left. */
async function pastTheAutosave() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 2500));
  });
}

async function expectRefusedAndHeld(server: Server) {
  // Red on base: the refusal was read as "no draft", and the published set
  // was installed as the matrix and offered to edit.
  const strip = await screen.findByTestId('perm-draft-unreadable', undefined, { timeout: 8000 });
  expect(strip).toHaveTextContent(t('engine.studio.refusal.draftUnreadable', 'en-US'));
  // The server's own sentence stays reachable, behind Details.
  expect(strip.querySelector('details')).toHaveTextContent(GATE_REFUSAL);
  expect(server.draftReads).toContainEqual(['permission', 'sales_perms', { packageId: 'app.a' }]);
  expect(screen.queryByText('a_account')).toBeNull();
  await pastTheAutosave();
  expect(server.savedOpts).toEqual([]);
}

describe('the package door opens no matrix over a draft the server refuses to read (objectstack#29148)', () => {
  it('the routed page: the strip says why, nothing is editable, and no save is sent', async () => {
    const server: Server = { refused: true, draftReads: [], savedOpts: [] };
    clientImpl = makeClient(server);
    renderDoor();
    await expectRefusedAndHeld(server);
  });

  it('the Studio Access pillar: the strip says why, nothing is editable, and no save is sent', async () => {
    const server: Server = { refused: true, draftReads: [], savedOpts: [] };
    clientImpl = makeClient(server);
    renderDoor({ studio: true });
    await expectRefusedAndHeld(server);
  });

  it('CONTROL: with no pending draft the published set opens, and an edit saves pinned to "no draft row"', async () => {
    const server: Server = { refused: false, draftReads: [], savedOpts: [] };
    clientImpl = makeClient(server);
    renderDoor();
    await screen.findByText('a_account', undefined, { timeout: 8000 });
    expect(screen.queryByTestId('perm-draft-unreadable')).toBeNull();

    const row = screen.getByText('a_account').closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'None' }));
    await waitFor(() => expect(server.savedOpts).toHaveLength(1), AUTOSAVE);
    expect(server.savedOpts[0]).toMatchObject({ mode: 'draft', packageId: 'app.a', ifNoneMatch: '*' });
    expect(server.savedOpts[0]).not.toHaveProperty('ifMatch');
  });
});

describe('the package door pins its save after a failed draft read only where the layers say no draft is pending (objectstack#41348)', () => {
  /** Another administrator's pending draft of the set. */
  const ELSEWHERE = { ...PUBLISHED, label: 'Sales (pending elsewhere)', objects: { a_account: { allowRead: true } } };

  it('layers that serve a pending draft beside a failed read open no matrix, and no save is sent over that draft', async () => {
    const server: Server = { refused: false, draftReads: [], savedOpts: [], failFirstRead: true, pending: ELSEWHERE, layersDraft: ELSEWHERE };
    clientImpl = makeClient(server);
    renderDoor();

    // Red on base: the failure was read as "no draft", the published set was
    // installed with no pin, and its autosave went out unpinned over the draft.
    const strip = await screen.findByTestId('perm-draft-unreadable', undefined, { timeout: 8000 });
    expect(strip).toHaveTextContent(UPSTREAM);
    // A failure is not worded as a draft withheld from this author.
    expect(strip).not.toHaveTextContent(t('engine.studio.refusal.draftUnreadable', 'en-US'));
    expect(screen.queryByText('a_account')).toBeNull();
    await pastTheAutosave();
    expect(server.savedOpts).toEqual([]);
  });

  it('layers that serve `draft: null` stand in for the failed read, and the autosave is pinned to "no draft row"', async () => {
    const server: Server = { refused: false, draftReads: [], savedOpts: [], failFirstRead: true, pending: null, layersDraft: null };
    clientImpl = makeClient(server);
    renderDoor();

    await screen.findByText('a_account', undefined, { timeout: 8000 });
    expect(screen.queryByTestId('perm-draft-unreadable')).toBeNull();
    const row = screen.getByText('a_account').closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'None' }));
    await waitFor(() => expect(server.savedOpts).toHaveLength(1), AUTOSAVE);
    // Red on base: the failed read pinned nothing, and the save went out unpinned.
    expect(server.savedOpts[0]).toMatchObject({ mode: 'draft', packageId: 'app.a', ifNoneMatch: '*' });
    expect(server.savedOpts[0]).not.toHaveProperty('ifMatch');
  });

  it('CONTROL: a draft read that succeeds still pins the autosave to the version it served', async () => {
    const server: Server = { refused: false, draftReads: [], savedOpts: [], pending: ELSEWHERE, layersDraft: ELSEWHERE };
    clientImpl = makeClient(server);
    renderDoor();

    await screen.findByText('a_account', undefined, { timeout: 8000 });
    const row = screen.getByText('a_account').closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'None' }));
    await waitFor(() => expect(server.savedOpts).toHaveLength(1), AUTOSAVE);
    expect(server.savedOpts[0]).toMatchObject({ mode: 'draft', packageId: 'app.a', ifMatch: 'hmac-sha256:pending' });
  });
});

describe('the header states nothing about a set whose draft could not be read (objectstack#41464)', () => {
  const COUNTS = `${tFormat('engine.studio.access.grantedOne', 'en-US', { count: 1 })} · ${tFormat('engine.studio.access.overridesOther', 'en-US', { count: 0 })}`;
  const REFUSALS: Array<[string, Partial<Server>]> = [
    ['403', { refused: true }],
    ['5xx', { failFirstRead: true }],
  ];
  const server = (over: Partial<Server> = {}): Server => ({ refused: false, draftReads: [], savedOpts: [], ...over });
  const strip = () => screen.findByTestId('perm-draft-unreadable', undefined, { timeout: 8000 });

  /** The Studio presentation as `StudioPermissionSetPage` mounts it: the host draws the header from the page's parts. */
  function framed(onDraftChangesRead: (changes: unknown) => void, publishNonce = 0) {
    return (
      <MemoryRouter>
        <PermissionMatrixEditPage
          type="permission"
          name="sales_perms"
          packageId="app.a"
          publishNonce={publishNonce}
          studio={{
            tab: 'objects',
            onTabChange: () => {},
            frame: {
              renderHeader: (parts: PermissionStudioHeaderParts) => <header data-testid="host-header">{parts.meta}</header>,
              onDraftChangesRead,
            },
          }}
        />
      </MemoryRouter>
    );
  }

  it.each(REFUSALS)('%s, the full-screen Studio page: the host is handed no counts', async (_status, over) => {
    clientImpl = makeClient(server(over));
    render(framed(() => {}));
    await strip();
    expect(screen.getByTestId('host-header')).toBeEmptyDOMElement();
  });

  it.each(REFUSALS)('%s, the page drawing its own Studio header: no counts', async (_status, over) => {
    clientImpl = makeClient(server(over));
    renderDoor({ studio: true });
    await strip();
    expect(screen.getByTestId('access-item-header')).not.toHaveTextContent(COUNTS.split(' · ')[1]);
  });

  it.each(REFUSALS)('%s, the routed page: no counts, Save or history beside the strip', async (_status, over) => {
    clientImpl = makeClient(server(over));
    renderDoor();
    await strip();
    expect(screen.queryByText(t('perm.stat.objectsGranted', 'en-US'))).toBeNull();
    expect(screen.queryByText(t('perm.stat.fieldOverrides', 'en-US'))).toBeNull();
    expect(screen.queryByTestId('history-button')).toBeNull();
    expect(screen.queryByRole('button', { name: t('engine.edit.save', 'en-US') })).toBeNull();
  });

  it('a re-read refused after a readable one: the counts go, and the host is told no draft provenance', async () => {
    const draftChanges = [{ path: ['label'], by: 'copilot', actor: 'u1', at: '2026-11-24T10:00:00.000Z' }];
    const readable = makeClient(server({ pending: PUBLISHED }));
    const read = readable.getDraft as unknown as (...args: unknown[]) => Promise<Record<string, unknown>>;
    clientImpl = { ...readable, getDraft: async (...args: unknown[]) => ({ ...(await read(...args)), draftChanges }) };
    const told = vi.fn();
    const { rerender } = render(framed(told));
    // CONTROL: a readable draft keeps its counts and its provenance.
    await waitFor(() => expect(screen.getByTestId('host-header')).toHaveTextContent(COUNTS), { timeout: 8000 });
    expect(told).toHaveBeenLastCalledWith(draftChanges);

    clientImpl.getDraft = makeClient(server({ refused: true })).getDraft;
    rerender(framed(told, 1));
    await strip();
    expect(screen.getByTestId('host-header')).toBeEmptyDOMElement();
    expect(told).toHaveBeenLastCalledWith(null);
  });

  it('CONTROL: a readable draft keeps the counts in both presentations', async () => {
    clientImpl = makeClient(server({ pending: PUBLISHED }));
    renderDoor({ studio: true });
    await screen.findByText('a_account', undefined, { timeout: 8000 });
    expect(screen.getByTestId('access-item-header')).toHaveTextContent(COUNTS);
    cleanup();
    renderDoor();
    await screen.findByText('a_account', undefined, { timeout: 8000 });
    expect(screen.getByText(t('perm.stat.objectsGranted', 'en-US'))).toBeInTheDocument();
  });
});
