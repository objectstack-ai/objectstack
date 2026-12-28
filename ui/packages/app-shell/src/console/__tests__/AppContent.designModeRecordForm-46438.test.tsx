// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46438 — the record form the console opens over a page saves
 * nothing while the app is in Design mode. Nothing on the page opens it there;
 * its own address (`?form=`) does.
 *
 * The form is a stand-in that shows what it was handed to save through; the
 * real one is saved in `designModeHoldsListEntries-46438.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import React from 'react';
import { render, cleanup, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
// First loads of the source's dynamic imports, paid at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const handed = vi.hoisted(() => ({ dataSource: null as any, mode: false }));
vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ModalForm: ({ dataSource }: { dataSource: unknown }) => {
    handed.dataSource = dataSource;
    return <div data-testid="modal-form" />;
  },
}));
// The shell, reduced to its Design mode.
vi.mock('../../layout/ConsoleLayout', async () => {
  const { DesignModeProvider } = await import('../../layout/designMode');
  return {
    ConsoleLayout: ({ children }: { children?: React.ReactNode }) => (
      <DesignModeProvider value={{ active: handed.mode } as never}>{children}</DesignModeProvider>
    ),
  };
});
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../../views/ObjectView', () => ({ ObjectView: () => null }));
vi.mock('../../views/RecordDetailView', () => ({ RecordDetailView: () => null }));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Ada', role: 'user' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

const adapter = vi.hoisted(() => ({
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
  create: vi.fn(async () => ({ id: 't1' })),
}));
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

const METADATA = {
  apps: [{ name: 'crm', label: 'CRM', isDefault: true, navigation: [] }],
  objects: [{ name: 'showcase_task', label: 'Task', fields: { subject: { type: 'text', label: 'Subject' } } }],
  loading: false,
  ensureType: undefined,
  error: null,
  refresh: async () => {},
};
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => METADATA,
}));

const ACTION_RUNNER = { execute: vi.fn(), runner: { registerHandler: () => {}, getContext: () => ({}) } };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ACTION_RUNNER,
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})));
afterAll(() => vi.unstubAllGlobals());

import { AppContent } from '../AppContent';

async function openForm(mode: boolean) {
  handed.mode = mode;
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })}>
      <MemoryRouter initialEntries={['/apps/crm/showcase_task?form=new']}>
        <Routes><Route path="/apps/:appName/*" element={<AppContent />} /></Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
  await screen.findByTestId('modal-form', undefined, { timeout: 5000 });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the console\'s record form at its own address (objectstack#46438)', () => {
  it('is refused in Design mode, with the reason', async () => {
    await openForm(true);
    await expect(handed.dataSource.create('showcase_task', {}))
      .rejects.toMatchObject({ userMessage: 'Records can’t be changed in Design mode.' });
    expect(adapter.create).not.toHaveBeenCalled();
  });

  it('saves outside it', async () => {
    await openForm(false);
    await expect(handed.dataSource.create('showcase_task', {})).resolves.toEqual({ id: 't1' });
    expect(adapter.create).toHaveBeenCalledTimes(1);
  });
});
