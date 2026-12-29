/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40011 item 5 — the console's edit dialog opens AT the field the
 * record page's "Edit in form" named. The name rides the history entry under
 * `RECORD_FORM_FOCUS_STATE`; the real `AppContent` reads it beside `?form=<id>`
 * and hands it to the real `ModalForm` as `focusField`, which focuses that
 * field's control.
 *
 * Measured from a real `AppContent` mount (the harness of
 * `AppContent.editDialogApprovalLock-27138`) with the real dialog:
 *   - the target is the LAST field of an open section, not the first editable
 *     one, so focus there can only come from the named hop;
 *   - the target sits in a section the object declares collapsed: the dialog
 *     draws it open and focuses it;
 *   - CONTROL: an entry with no name focuses the first field, as before.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { registerAllFields } from '@object-ui/fields';
// The console chain reaches `@objectstack/lint` behind a dynamic import; pay its first load at collection.
import '@objectstack/lint';
import { RECORD_FORM_FOCUS_STATE } from '../../utils/recordFormNavigation';

registerAllFields();

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => <div data-testid="create-app-page" />,
  EditAppPage: () => <div data-testid="edit-app-page" />,
  DashboardDesignPage: () => <div data-testid="dashboard-design-page" />,
}));

vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="console-layout">{children}</div>
  ),
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../../views/ObjectView', () => ({ ObjectView: () => <div data-testid="object-view" /> }));
vi.mock('../../views/RecordFormPage', () => ({
  RecordFormPage: () => <div data-testid="record-form-page" />,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

const HOOK = {
  name: 'crm_hook',
  label: 'Hook',
  fields: {
    title: { type: 'text', label: 'Title' },
    url: { type: 'text', label: 'URL' },
    api_key: { type: 'password', label: 'API Key' },
  },
  form: { type: 'modal' },
};
const VAULT = {
  name: 'crm_vault',
  label: 'Vault',
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'secrets', label: 'Secrets', collapse: 'collapsed' },
  ],
  fields: {
    title: { type: 'text', label: 'Title', group: 'basic' },
    signing_secret: { type: 'password', label: 'Signing Secret', group: 'secrets' },
  },
  form: { type: 'modal' },
};
const OBJECTS = [HOOK, VAULT];

const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
  getObjectSchema: vi.fn(async (name: string) => structuredClone(OBJECTS.find((o) => o.name === name))),
  findOne: vi.fn(async () => ({ id: 'r1', title: 'One', url: 'https://example.com' })),
  find: vi.fn(async () => ({ data: [] })),
  create: vi.fn(),
  update: vi.fn(),
};
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));

const APPS = [{ name: 'crm', label: 'CRM', isDefault: true, navigation: [] }];

// One value for the whole run: effects key on these members.
const METADATA = {
  apps: APPS,
  objects: OBJECTS,
  loading: false,
  ensureType: undefined,
  error: null,
  refresh: async () => {},
};
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => METADATA,
}));

const ACTION_RUNNER = { execute: () => {}, runner: { registerHandler: () => {}, getContext: () => ({}) } };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ACTION_RUNNER,
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

import { AppContent } from '../AppContent';

// The dialog's lock reads answer "not locked"; no read reaches a socket.
vi.stubGlobal('fetch', vi.fn(async () =>
  new Response(JSON.stringify({ success: true, data: { locked: false } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }),
));
afterAll(() => vi.unstubAllGlobals());
afterEach(cleanup);

function openEdit(object: string, focus?: string) {
  const state = focus ? { [RECORD_FORM_FOCUS_STATE]: focus } : undefined;
  render(
    <MemoryRouter initialEntries={[{ pathname: `/apps/crm/${object}`, search: '?form=r1', state }]}>
      <Routes>
        <Route path="/apps/:appName/*" element={<AppContent />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('[#40011] the console edit dialog opens at the named field', () => {
  it('a history entry naming api_key (not the first field) puts focus in its control', async () => {
    openEdit('crm_hook', 'api_key');
    const key = await screen.findByLabelText('API Key', {}, { timeout: 5000 });
    await waitFor(() => expect(document.activeElement).toBe(key), { timeout: 5000 });
  });

  it('a name in a section the object declares collapsed: the section opens and its control takes focus', async () => {
    openEdit('crm_vault', 'signing_secret');
    const secret = await screen.findByLabelText('Signing Secret', {}, { timeout: 5000 });
    await waitFor(() => expect(document.activeElement).toBe(secret), { timeout: 5000 });
    expect(secret.closest('[hidden]')).toBeNull();
  });

  it('CONTROL: with no name, the first field takes focus', async () => {
    openEdit('crm_hook');
    const title = await screen.findByLabelText('Title', {}, { timeout: 5000 });
    await waitFor(() => expect(document.activeElement).toBe(title), { timeout: 5000 });
  });
});
