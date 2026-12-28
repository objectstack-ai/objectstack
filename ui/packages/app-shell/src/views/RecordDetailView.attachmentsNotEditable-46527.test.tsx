// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46527 — a record page that knows its reader may not edit the
 * record tells the attachments panel, by the answer its own Edit button waits
 * for. The record view is real; the verdict is a double, and the panel is
 * replaced by a probe of what it is told.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// First load of the source's dynamic import, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';

const { state } = vi.hoisted(() => ({ state: { verdict: true as boolean | 'checking' } }));
vi.mock('@object-ui/auth', async (importOriginal) => {
  const auth = { user: { id: 'u1', name: 'Ada' }, activeOrganization: null };
  return { ...(await importOriginal<Record<string, unknown>>()), useAuth: () => auth };
});
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('@object-ui/plugin-detail', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordEditable: () => state.verdict,
}));

import { I18nProvider } from '@object-ui/i18n';
import { ComponentRegistry } from '@object-ui/core';
import { MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-detail';
import { RecordNotEditableContext, recordRef } from './attachmentLink';
import { RecordDetailView } from './RecordDetailView';

const DEAL = { name: 'crm_deal', label: 'Deal', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } };
ComponentRegistry.register('not-editable-probe', (() => (
  <p data-testid="told">{React.useContext(RecordNotEditableContext) ?? 'nothing'}</p>
)) as never);
const PAGE = {
  name: 'crm_deal_detail', label: 'Detail', type: 'record', object: 'crm_deal', kind: 'full', isDefault: true,
  regions: [{ name: 'main', width: 'full', components: [{ type: 'not-editable-probe', properties: {} }] }],
};
const adapter = {
  find: async () => ({ data: [], total: 0 }),
  findOne: async (_object: string, id: string) => ({ id, name: 'Big deal' }),
  getObjectSchema: async () => DEAL,
  onMutation: () => () => {},
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  [false, recordRef('crm_deal', 'D-1')],
  ['checking' as const, 'nothing'],
  [true, 'nothing'],
])('the answer %s tells the panel %s', async (verdict, told) => {
  state.verdict = verdict;
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
  const pages = [PAGE];
  const metadata = {
    objects: [DEAL], pages, apps: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async () => null, getItemsByType: (type: string) => (type === 'page' ? pages : []), getTypeStatus: () => 'ready',
  };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata as never}>
        <SchemaRendererProvider dataSource={adapter as never}>
          <MemoryRouter initialEntries={['/apps/crm/crm_deal/record/D-1']}>
            <Routes>
              <Route path="/apps/:appName/:objectName/record/:recordId" element={<RecordDetailView dataSource={adapter as never} objects={[DEAL]} onEdit={() => {}} />} />
            </Routes>
          </MemoryRouter>
        </SchemaRendererProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('told')).toHaveTextContent(told), { timeout: 5000 });
});
