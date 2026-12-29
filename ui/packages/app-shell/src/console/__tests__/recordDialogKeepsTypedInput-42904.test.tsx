/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42904 — what a person typed in a record dialog is still there
 * after a lookup's options land, and the dialog keeps its width.
 *
 * The console loses the text when the late answer carries a renewed session
 * token (`set-auth-token`): the provider re-reads the session, and before this
 * card it held the fresh `user` object that read answered. The organization
 * list then loaded again, `RequireOrganization` drew its fallback in place of
 * the page while it did, and the dialog came back empty.
 *
 * Real `AuthProvider`, `createAuthenticatedFetch`, `RequireOrganization` and
 * `ModalForm`, with a real lookup field whose options read is held open while
 * the test types. Only the auth server and the wire are doubles.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider, TokenStorage, createAuthenticatedFetch, useAuth } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';
import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererContext } from '@object-ui/react';
import { ModalForm } from '@object-ui/plugin-form';
import type { DataSource } from '@object-ui/types';

vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: [], loading: false, getTypeStatus: () => 'ready' }),
}));

import { RequireOrganization } from '../ConsoleShell';

// Loaded here, at collection, so no timed case pays for the first load.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

registerAllFields();

const ORG = { id: 'org_1', name: 'First Org', slug: 'first' } as AuthOrganization;

/** Eight fields, one of them a lookup and one with a default: a wide dialog. */
const TIME_ENTRY = {
  name: 'time_entry',
  label: 'Time Entry',
  fields: {
    name: { type: 'text', label: 'Name' },
    activity: { type: 'text', label: 'Activity', defaultValue: 'delivery' },
    project: { type: 'lookup', label: 'Project', reference: 'project' },
    is_billable: { type: 'boolean', label: 'Billable', defaultValue: true },
    a: { type: 'text', label: 'A' },
    b: { type: 'text', label: 'B' },
    c: { type: 'text', label: 'C' },
    d: { type: 'text', label: 'D' },
  },
};
const PROJECT = { name: 'project', label: 'Project', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } };

/** A fresh user object on every session read, as the wire gives one. */
function authServer() {
  let userId = 'u_1';
  const client = {
    getConfig: vi.fn(async () => ({ features: { multiOrgEnabled: true } })),
    getSession: vi.fn(async () => ({
      user: { id: userId, name: 'Ada', email: 'ada@example.com', positions: ['org_member'] },
      session: { token: 'tok', activeOrganizationId: ORG.id },
    })),
    signOut: vi.fn().mockResolvedValue(undefined),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn().mockResolvedValue(null),
  };
  return { client: client as unknown as AuthClient, reads: client, becomeUser: (id: string) => { userId = id; } };
}

function Ready() {
  const { user, activeOrganization, isMembershipResolved } = useAuth();
  return <span data-testid="ready">{user && activeOrganization && isMembershipResolved ? user.id : 'no'}</span>;
}

const field = (name: string) => document.body.querySelector<HTMLInputElement>(`[role="dialog"] [name="${name}"]`)!;

/** The record dialog on screen: the lookup's own popover is a dialog too. */
const dialogOf = (name: string) => field(name)?.closest<HTMLElement>('[role="dialog"]') ?? null;

/** Open the dialog, type while the lookup's options are out, then let them land. */
async function typeWhileOptionsLoad(server: ReturnType<typeof authServer>, renewedToken?: string) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!String(url).includes('/api/v1/data/project')) return new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } });
    await held;
    return new Response(JSON.stringify({ data: [{ id: 'p1', name: 'ERP rollout' }], total: 1 }), {
      status: 200,
      headers: { 'content-type': 'application/json', ...(renewedToken ? { 'set-auth-token': renewedToken } : {}) },
    });
  }));
  const authFetch = createAuthenticatedFetch();
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'project' ? PROJECT : TIME_ENTRY)),
    find: vi.fn(async (object: string) => (await authFetch(`/api/v1/data/${object}`)).json()),
    findOne: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
  } as unknown as DataSource;

  render(
    <AuthProvider authUrl="/api/auth" client={server.client}>
      <Ready />
      <MemoryRouter>
        <RequireOrganization>
          {/* The lookup reads its records through the renderer context, as in the console. */}
          <SchemaRendererContext.Provider value={{ dataSource } as never}>
          <ModalForm
            schema={{ type: 'object-form', formType: 'modal', objectName: 'time_entry', mode: 'create', open: true, title: 'Create Time Entry', fields: Object.keys(TIME_ENTRY.fields) }}
            dataSource={dataSource}
            objectDef={TIME_ENTRY}
          />
          </SchemaRendererContext.Provider>
        </RequireOrganization>
      </MemoryRouter>
    </AuthProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('u_1'));
  await waitFor(() => expect(field('name')).not.toBeNull(), { timeout: 5000 });
  const dialog = dialogOf('name')!;
  const width = dialog.className;

  // Open the lookup, so its options read is out, then close it and type on.
  fireEvent.click(within(dialog).getByTestId('lookup-trigger-project'));
  await waitFor(() => expect((dataSource.find as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith('project', expect.anything()));
  const trigger = within(dialog).getByTestId('lookup-trigger-project');
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  field('name').focus();
  fireEvent.change(field('name'), { target: { value: 'typed name' } });
  fireEvent.change(field('activity'), { target: { value: 'typed over the default' } });
  field('name').setSelectionRange(5, 5);

  await act(async () => { release(); });
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { dialog, width };
}

beforeEach(() => {
  localStorage.clear();
  TokenStorage.set('token-before');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('a record dialog keeps what was typed while a lookup loads (objectstack#42904)', () => {
  it('the options land: text, focus, caret and width stay', async () => {
    const { dialog, width } = await typeWhileOptionsLoad(authServer());
    expect(dialogOf('name')).toBe(dialog);
    expect(dialog.className).toBe(width);
    expect(field('name').value).toBe('typed name');
    expect(field('activity').value).toBe('typed over the default');
    expect(document.activeElement).toBe(field('name'));
    expect(field('name').selectionStart).toBe(5);
  });

  it('the options land with a renewed session token: the same dialog, text, focus, caret and width', async () => {
    const server = authServer();
    const { dialog, width } = await typeWhileOptionsLoad(server, 'token-after');
    // The renewal was taken, and the session read again for it.
    expect(TokenStorage.get()).toBe('token-after');
    expect(server.reads.getSession).toHaveBeenCalledTimes(2);

    expect(dialogOf('name')).toBe(dialog);
    expect(dialog.isConnected).toBe(true);
    expect(dialog.className).toBe(width);
    expect(field('name').value).toBe('typed name');
    expect(field('activity').value).toBe('typed over the default');
    expect(document.activeElement).toBe(field('name'));
    expect(field('name').selectionStart).toBe(5);
    // The person did not change, so nothing about them is loaded again.
    expect(server.reads.listOrganizations).toHaveBeenCalledTimes(1);
  });

  it('CONTROL: a renewal that names a different person still replaces the page', async () => {
    const server = authServer();
    const run = typeWhileOptionsLoad(server, 'token-after');
    await waitFor(() => expect(server.reads.getSession).toHaveBeenCalledTimes(1));
    server.becomeUser('u_2');
    const { dialog } = await run;
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('u_2'));
    expect(dialog.isConnected).toBe(false);
    expect(server.reads.listOrganizations).toHaveBeenCalledTimes(2);
  });
});
