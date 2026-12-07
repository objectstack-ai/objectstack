// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Connected rail beside the Connect an AI Assistant steps: the AI
 * assistants the signed-in person authorized, and their API keys that still
 * work, with the count of both in the title (objectstack#39906).
 *
 *  - §1 assistants come from `oauth.authorizedClients.list()`: name (or the
 *    client id when the client declares none), the granted scopes in the
 *    consent page's own words, and "in the hour from" the recorded last use or
 *    "not recorded"; the organization only when it is not the active one;
 *  - §1b Revoke on an assistant row asks first, in the row itself, naming the
 *    assistant; Cancel withdraws nothing; confirming calls `withdraw(id)` and
 *    reads the list again, and a refused withdraw (the grant already gone)
 *    names the refusal and reads the list again too;
 *  - §2 keys are the person's OWN `sys_api_key` rows: the read filters on the
 *    signed-in user (a platform administrator's unfiltered read answers every
 *    person's keys) and never selects the secret; only a key that still works
 *    is listed — a revoked or expired key is not connected;
 *  - §3 Revoke on a key asks first, in the row, naming the key; Cancel writes
 *    nothing; confirming writes `revoked: true`, the list re-reads in place and
 *    the key leaves it;
 *  - §4 empty, failed and signed-out states;
 *  - §5 the administrator's widget `mcp:authorized-assistants` on a `sys_user`
 *    record page: it reads the person from the bound record, lists through
 *    `listForUser` and revokes through `withdrawForUser`, and renders nothing
 *    off a `sys_user` record;
 *  - §6 the person's own widget `auth:authorized-assistants`, the body of
 *    Account → Security → Authorized AI Assistants (objectstack#39905): the
 *    same rows through the person's own `list()`, never an administrator's
 *    door, and no API keys.
 *
 * `t` echoes the key with any interpolation values appended, so assertions
 * read which string was asked for and with what.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const vals = opts ? Object.values(opts).filter((v) => typeof v === 'string' || typeof v === 'number') : [];
      return vals.length ? `«${key}|${vals.join('|')}»` : `«${key}»`;
    },
    language: 'en',
  }),
}));

let adapter: unknown = null;
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

let authUser: { id: string } | null = { id: 'user_me' };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: authUser,
    activeOrganization: { id: 'org_here', name: 'Here Inc' },
    organizations: [
      { id: 'org_here', name: 'Here Inc' },
      { id: 'org_other', name: 'Other Ltd' },
    ],
  }),
}));

import { ComponentRegistry } from '@object-ui/core';
import { notifyDataChanged, RecordContextProvider } from '@object-ui/react';
import { AuthorizedAccessList } from './AuthorizedAccessList';
import { ManagedPersonAssistants } from './ManagedPersonAssistants';
import { OwnAuthorizedAssistants } from './AuthorizedAssistantsWidget';

type Row = Record<string, unknown>;

const CLIENTS = [
  {
    id: 'consent_1',
    clientId: 'client_cursor',
    name: 'Cursor',
    scopes: ['data:read', 'offline_access'],
    organizationId: 'org_here',
    authorizedAt: '2026-11-06T21:12:21.007Z',
    lastUsedAt: null,
  },
  {
    id: 'consent_2',
    clientId: 'client_desktop',
    name: 'Claude Desktop',
    scopes: ['data:read', 'data:write', 'made:up'],
    organizationId: 'org_other',
    authorizedAt: '2026-11-06T21:12:20.843Z',
    lastUsedAt: '2026-11-06T21:00:00.000Z',
  },
  {
    id: 'consent_3',
    clientId: 'client_nameless',
    name: null,
    scopes: [],
    organizationId: null,
    authorizedAt: null,
    lastUsedAt: null,
  },
];

const FAR_FUTURE = '2999-01-01T00:00:00.000Z';
let keyRows: Row[];
let listMock: ReturnType<typeof vi.fn>;
let withdrawMock: ReturnType<typeof vi.fn>;
let listForUserMock: ReturnType<typeof vi.fn>;
let withdrawForUserMock: ReturnType<typeof vi.fn>;
let granted: typeof CLIENTS;
let findMock: ReturnType<typeof vi.fn>;
let updateMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  authUser = { id: 'user_me' };
  keyRows = [
    { id: 'k_active', name: 'ci key', prefix: 'osk_abc', created_at: '2026-11-01T10:00:00.000Z', last_used_at: '2026-11-06T21:12:47.191Z', expires_at: FAR_FUTURE, revoked: false },
    { id: 'k_unused', name: 'spare key', prefix: 'osk_def', created_at: '2026-11-02T10:00:00.000Z', last_used_at: null, expires_at: null, revoked: false },
    { id: 'k_revoked', name: 'old key', prefix: 'osk_ghi', created_at: '2026-10-01T10:00:00.000Z', last_used_at: null, expires_at: FAR_FUTURE, revoked: true },
    { id: 'k_expired', name: 'stale key', prefix: 'osk_jkl', created_at: '2026-01-01T10:00:00.000Z', last_used_at: null, expires_at: '2026-02-01T00:00:00.000Z', revoked: false },
  ];
  granted = [...CLIENTS];
  listMock = vi.fn(async () => ({ clients: [...granted], truncated: false }));
  withdrawMock = vi.fn(async (id: string) => {
    if (!granted.some((c) => c.id === id)) throw new Error('No authorized assistant you may withdraw matches the supplied id.');
    granted = granted.filter((c) => c.id !== id);
    return { id };
  });
  listForUserMock = vi.fn(async () => ({ clients: [...granted], truncated: false }));
  withdrawForUserMock = vi.fn(async (_userId: string, id: string) => {
    granted = granted.filter((c) => c.id !== id);
    return { id };
  });
  findMock = vi.fn(async () => ({ data: keyRows.map((r) => ({ ...r })) }));
  updateMock = vi.fn(async (resource: string, id: string, patch: Row) => {
    keyRows = keyRows.map((r) => (r.id === id ? { ...r, ...patch } : r));
    // What the console's mutation bridge does for every adapter write.
    notifyDataChanged({ objectName: resource, recordId: id });
    return keyRows.find((r) => r.id === id);
  });
  adapter = {
    getClient: () => ({
      oauth: {
        authorizedClients: {
          list: listMock,
          withdraw: withdrawMock,
          listForUser: listForUserMock,
          withdrawForUser: withdrawForUserMock,
        },
      },
    }),
    find: findMock,
    update: updateMock,
  };
});

afterEach(() => {
  cleanup();
});

async function renderSettled() {
  render(<AuthorizedAccessList />);
  await screen.findAllByTestId('authorized-assistant');
  await screen.findAllByTestId('api-key-row');
}

function assistantRow(name: string): HTMLElement {
  const row = screen.getAllByTestId('authorized-assistant').find((el) => el.textContent?.includes(name));
  if (!row) throw new Error(`no assistant row for ${name}`);
  return row;
}

/** Presses Revoke on a row and answers the question that takes the row's place. */
function askRevoke(row: HTMLElement, testId: 'authorized-assistant' | 'api-key-row'): HTMLElement {
  fireEvent.click(within(row).getByRole('button', { name: '«connectAgent.access.revoke»' }));
  const asking = screen.getAllByTestId(testId).filter((el) => el.dataset.confirming === 'true');
  expect(asking).toHaveLength(1);
  // The question is the row's own: no modal opens.
  expect(screen.queryByRole('alertdialog')).toBeNull();
  return asking[0];
}

function keyRow(name: string): HTMLElement {
  const row = screen.getAllByTestId('api-key-row').find((el) => el.textContent?.includes(name));
  if (!row) throw new Error(`no key row for ${name}`);
  return row;
}

describe('§1 authorized assistants', () => {
  it('lists each grant with its name, scopes in consent words and last use; the title counts every row', async () => {
    await renderSettled();
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('authorized-assistant')).toHaveLength(3);
    // Three assistants and the two keys that still work.
    expect(screen.getByTestId('connected-count')).toHaveTextContent('5');
    // The acts-as-you line sits under the title.
    expect(screen.getByText('«connectAgent.access.body»')).toBeInTheDocument();

    const desktop = assistantRow('Claude Desktop');
    expect(within(desktop).getByText(/«oauth\.consent\.scope\.dataRead»/)).toBeInTheDocument();
    expect(within(desktop).getByText(/«oauth\.consent\.scope\.dataWrite»/)).toBeInTheDocument();
    // A scope the page cannot name is shown as unrecognised, never dropped.
    expect(within(desktop).getByText(/«oauth\.consent\.scope\.unrecognised\|made:up»/)).toBeInTheDocument();
    // An hour-coarse use reads as "in the hour from", never as a moment.
    expect(within(desktop).getByText(/^«connectAgent\.access\.lastUsedHour\|/)).toBeInTheDocument();

    const cursor = assistantRow('Cursor');
    expect(within(cursor).getByText('«connectAgent.access.notRecorded»')).toBeInTheDocument();
    expect(within(cursor).getByText(/«oauth\.consent\.scope\.offlineAccess»/)).toBeInTheDocument();
  });

  it('names the organization only when it is not the active one', async () => {
    await renderSettled();
    expect(within(assistantRow('Claude Desktop')).getByText('«connectAgent.access.inOrganization|Other Ltd»')).toBeInTheDocument();
    expect(within(assistantRow('Cursor')).queryByText(/inOrganization/)).toBeNull();
  });

  it('shows the client id beside the fallback when the client declares no name', async () => {
    await renderSettled();
    const nameless = assistantRow('client_nameless');
    expect(within(nameless).getByText('«connectAgent.access.unnamed»')).toBeInTheDocument();
  });

  it('offers a Revoke on every assistant row', async () => {
    await renderSettled();
    for (const row of screen.getAllByTestId('authorized-assistant')) {
      expect(within(row).getByRole('button', { name: '«connectAgent.access.revoke»' })).toBeInTheDocument();
    }
    expect(screen.queryByText(/connectAgent\.access\.truncated/)).toBeNull();
  });

  it('says when the server answered only the newest grants', async () => {
    listMock.mockResolvedValueOnce({ clients: CLIENTS, truncated: true });
    await renderSettled();
    expect(screen.getByText('«connectAgent.access.truncated»')).toBeInTheDocument();
  });
});

describe('§1b revoking an assistant', () => {
  it('asks first, naming the assistant; Cancel withdraws nothing', async () => {
    await renderSettled();
    const asking = askRevoke(assistantRow('Claude Desktop'), 'authorized-assistant');
    expect(within(asking).getByText('«connectAgent.access.withdrawTitle|Claude Desktop»')).toBeInTheDocument();
    expect(within(asking).getByText('«connectAgent.access.withdrawBody»')).toBeInTheDocument();
    fireEvent.click(within(asking).getByRole('button', { name: '«common.cancel»' }));
    expect(screen.getAllByTestId('authorized-assistant').some((el) => el.dataset.confirming)).toBe(false);
    expect(withdrawMock).not.toHaveBeenCalled();
  });

  it('names a nameless assistant by the fallback in the confirm', async () => {
    await renderSettled();
    const asking = askRevoke(assistantRow('client_nameless'), 'authorized-assistant');
    expect(within(asking).getByText('«connectAgent.access.withdrawTitle|«connectAgent.access.unnamed»»')).toBeInTheDocument();
  });

  it('confirming withdraws the grant by its id and reads the list again', async () => {
    await renderSettled();
    const asking = askRevoke(assistantRow('Claude Desktop'), 'authorized-assistant');
    fireEvent.click(within(asking).getByRole('button', { name: '«connectAgent.access.revoke»' }));

    await waitFor(() => expect(withdrawMock).toHaveBeenCalledWith('consent_2'));
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getAllByTestId('authorized-assistant')).toHaveLength(2));
    expect(screen.queryByText('Claude Desktop')).toBeNull();
    // An assistant withdraw is not a key write: the keys are not re-read.
    expect(findMock).toHaveBeenCalledTimes(1);
    expect(withdrawForUserMock).not.toHaveBeenCalled();
  });

  it('a refused withdraw names the refusal and still reads the list again', async () => {
    await renderSettled();
    // Withdrawn elsewhere after this page read the list: the server answers 404.
    granted = granted.filter((c) => c.id !== 'consent_1');
    const asking = askRevoke(assistantRow('Cursor'), 'authorized-assistant');
    fireEvent.click(within(asking).getByRole('button', { name: '«connectAgent.access.revoke»' }));

    expect(await screen.findByText(/No authorized assistant you may withdraw/)).toBeInTheDocument();
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('Cursor')).toBeNull());
  });
});

describe('§2 API keys', () => {
  it("reads only the signed-in person's own keys, and never the secret", async () => {
    await renderSettled();
    expect(findMock).toHaveBeenCalledTimes(1);
    const [resource, params] = findMock.mock.calls[0] as [string, Row];
    expect(resource).toBe('sys_api_key');
    expect(params.$filter).toEqual({ user_id: 'user_me' });
    expect(params.$select).toEqual(['id', 'name', 'prefix', 'created_at', 'last_used_at', 'expires_at', 'revoked']);
    expect(params.$select).not.toContain('key');
    expect(params.$select).not.toContain('key_hash');
  });

  it('lists only keys that still work, each with its scope, last use or never used, and a Revoke', async () => {
    await renderSettled();
    expect(screen.getAllByTestId('api-key-row')).toHaveLength(2);
    expect(screen.queryByText('old key')).toBeNull();
    expect(screen.queryByText('stale key')).toBeNull();
    expect(within(keyRow('ci key')).getByText(/^«connectAgent\.access\.keyLastUsed\|/)).toBeInTheDocument();
    expect(within(keyRow('ci key')).getByText('«connectAgent.access.keyScope»')).toBeInTheDocument();
    expect(within(keyRow('spare key')).getByText('«connectAgent.access.neverUsed»')).toBeInTheDocument();

    expect(within(keyRow('ci key')).getByRole('button', { name: '«connectAgent.access.revoke»' })).toBeInTheDocument();
    expect(within(keyRow('spare key')).getByRole('button', { name: '«connectAgent.access.revoke»' })).toBeInTheDocument();
  });
});

describe('§3 revoking a key', () => {
  it('asks first, naming the key; Cancel writes nothing', async () => {
    await renderSettled();
    const asking = askRevoke(keyRow('ci key'), 'api-key-row');
    expect(within(asking).getByText('«connectAgent.access.revokeTitle|ci key»')).toBeInTheDocument();
    expect(within(asking).getByText('«connectAgent.access.revokeBody»')).toBeInTheDocument();
    fireEvent.click(within(asking).getByRole('button', { name: '«common.cancel»' }));
    expect(screen.getAllByTestId('api-key-row').some((el) => el.dataset.confirming)).toBe(false);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('confirming writes revoked: true, re-reads the list in place, and the key leaves it', async () => {
    await renderSettled();
    const asking = askRevoke(keyRow('ci key'), 'api-key-row');
    fireEvent.click(within(asking).getByRole('button', { name: '«connectAgent.access.revoke»' }));

    await waitFor(() => expect(updateMock).toHaveBeenCalledWith('sys_api_key', 'k_active', { revoked: true }));
    await waitFor(() => expect(findMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('ci key')).toBeNull());
    expect(screen.getByTestId('connected-count')).toHaveTextContent('4');
    // The assistants are not re-read by a key write.
    expect(listMock).toHaveBeenCalledTimes(1);
  });
});

describe('§4 empty, failed and signed-out states', () => {
  it('says so when there is nothing to list', async () => {
    listMock.mockResolvedValueOnce({ clients: [], truncated: false });
    findMock.mockResolvedValueOnce({ data: [] });
    render(<AuthorizedAccessList />);
    expect(await screen.findByText('«connectAgent.access.assistantsEmpty»')).toBeInTheDocument();
    expect(await screen.findByText('«connectAgent.access.keysEmpty»')).toBeInTheDocument();
  });

  it('names a failed read instead of showing an empty list', async () => {
    listMock.mockRejectedValueOnce(new Error('boom'));
    findMock.mockRejectedValueOnce(new Error('nope'));
    render(<AuthorizedAccessList />);
    expect(await screen.findByText('«connectAgent.access.loadFailed|boom»')).toBeInTheDocument();
    expect(await screen.findByText('«connectAgent.access.loadFailed|nope»')).toBeInTheDocument();
    expect(screen.queryByText('«connectAgent.access.assistantsEmpty»')).toBeNull();
  });

  it('renders nothing and reads nothing without a signed-in person or an adapter', () => {
    authUser = null;
    const { container, unmount } = render(<AuthorizedAccessList />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    authUser = { id: 'user_me' };
    adapter = null;
    const second = render(<AuthorizedAccessList />);
    expect(second.container).toBeEmptyDOMElement();
    expect(listMock).not.toHaveBeenCalled();
    expect(findMock).not.toHaveBeenCalled();
  });
});

describe('§5 the administrator widget on a person\'s record page', () => {
  const renderOn = (objectName: string, recordId: string | null) =>
    render(
      <RecordContextProvider objectName={objectName} recordId={recordId}>
        <ManagedPersonAssistants />
      </RecordContextProvider>,
    );

  it('is registered as mcp:authorized-assistants', () => {
    expect(ComponentRegistry.get('mcp:authorized-assistants')).toBeDefined();
  });

  it("lists the person's grants through listForUser and revokes through withdrawForUser", async () => {
    renderOn('sys_user', 'user_mia');
    await screen.findAllByTestId('authorized-assistant');
    expect(listForUserMock).toHaveBeenCalledWith('user_mia');
    expect(listMock).not.toHaveBeenCalled();
    expect(screen.getByText('«connectAgent.access.managedBody»')).toBeInTheDocument();

    const asking = askRevoke(assistantRow('Cursor'), 'authorized-assistant');
    expect(within(asking).getByText('«connectAgent.access.withdrawTitle|Cursor»')).toBeInTheDocument();
    fireEvent.click(within(asking).getByRole('button', { name: '«connectAgent.access.revoke»' }));

    await waitFor(() => expect(withdrawForUserMock).toHaveBeenCalledWith('user_mia', 'consent_1'));
    await waitFor(() => expect(listForUserMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('Cursor')).toBeNull());
    expect(withdrawMock).not.toHaveBeenCalled();
  });

  it('speaks of this person when the list is empty or truncated', async () => {
    listForUserMock.mockResolvedValueOnce({ clients: [], truncated: false });
    const first = renderOn('sys_user', 'user_mia');
    expect(await screen.findByText('«connectAgent.access.managedEmpty»')).toBeInTheDocument();
    expect(screen.queryByText('«connectAgent.access.assistantsEmpty»')).toBeNull();
    first.unmount();
    listForUserMock.mockResolvedValueOnce({ clients: CLIENTS, truncated: true });
    renderOn('sys_user', 'user_mia');
    expect(await screen.findByText('«connectAgent.access.managedTruncated»')).toBeInTheDocument();
  });

  it('names a refused read (not a platform administrator) instead of an empty list', async () => {
    listForUserMock.mockRejectedValueOnce(new Error('Admin role required'));
    renderOn('sys_user', 'user_mia');
    expect(await screen.findByText('«connectAgent.access.loadFailed|Admin role required»')).toBeInTheDocument();
    expect(screen.queryByText('«connectAgent.access.managedEmpty»')).toBeNull();
  });

  it("renders nothing and reads nothing off a sys_user record", () => {
    const other = renderOn('crm_account', 'acc_1');
    expect(other.container).toBeEmptyDOMElement();
    other.unmount();
    const unbound = render(<ManagedPersonAssistants />);
    expect(unbound.container).toBeEmptyDOMElement();
    unbound.unmount();
    const noId = renderOn('sys_user', null);
    expect(noId.container).toBeEmptyDOMElement();
    expect(listForUserMock).not.toHaveBeenCalled();
  });
});

describe("§6 the person's own widget in Account → Security", () => {
  it('is registered as auth:authorized-assistants', () => {
    expect(ComponentRegistry.get('auth:authorized-assistants')).toBeDefined();
  });

  it("lists the signed-in person's own grants through list(), never an administrator's door, and no keys", async () => {
    render(<OwnAuthorizedAssistants />);
    await screen.findAllByTestId('authorized-assistant');
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(listForUserMock).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('authorized-assistant')).toHaveLength(CLIENTS.length);
    expect(assistantRow('Cursor')).toBeInTheDocument();
    expect(screen.queryAllByTestId('api-key-row')).toEqual([]);
    expect(findMock).not.toHaveBeenCalled();
  });

  it('renders nothing for a signed-out visitor, and reads nothing', () => {
    authUser = null;
    const { container } = render(<OwnAuthorizedAssistants />);
    expect(container.querySelector('[data-testid="authorized-assistant"]')).toBeNull();
    expect(listMock).not.toHaveBeenCalled();
  });
});
