/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40011 item 5 — the full-page edit form opens AT the field the
 * record page's "Edit in form" named. The name rides the history entry under
 * `RECORD_FORM_FOCUS_STATE`; the real `RecordFormPage` reads it and hands it to
 * `watchNamedFieldFocus`, which focuses that row's control once the real
 * `ObjectForm` draws it.
 *
 * The target here is NOT the first editable field, so focus on it can only
 * come from the named hop. CONTROL: an entry with no name leaves focus alone.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { registerAllFields } from '@object-ui/fields';
import { RECORD_FORM_FOCUS_STATE } from '../utils/recordFormNavigation';
import { RecordFormPage } from './RecordFormPage';

registerAllFields();

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'admin' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  }),
}));

const HOOK = {
  name: 'crm_hook',
  label: 'Hook',
  fields: {
    title: { type: 'text', label: 'Title' },
    url: { type: 'text', label: 'URL' },
    api_key: { type: 'password', label: 'API Key' },
  },
};

const { ENV } = vi.hoisted(() => ({ ENV: { adapter: null as unknown } }));

vi.mock('../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ objects: [HOOK], loading: false }),
}));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => ENV.adapter }));

afterEach(cleanup);

function openEdit(state?: Record<string, unknown>) {
  ENV.adapter = {
    getObjectSchema: vi.fn(async () => structuredClone(HOOK)),
    findOne: vi.fn(async () => ({ id: 'h1', title: 'Hook', url: 'https://example.com', api_key: 'k' })),
    find: vi.fn(async () => ({ data: [] })),
    create: vi.fn(),
    update: vi.fn(async () => ({ id: 'h1' })),
  };
  render(
    <MemoryRouter initialEntries={[{ pathname: '/apps/crm/crm_hook/record/h1/edit', state }]}>
      <Routes>
        <Route path="/apps/:appName/:objectName/record/:recordId/edit" element={<RecordFormPage mode="edit" />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('the full-page edit form opens at the named field (objectstack#40011)', () => {
  it('a history entry naming api_key puts focus in its control', async () => {
    openEdit({ [RECORD_FORM_FOCUS_STATE]: 'api_key' });
    const key = await screen.findByLabelText('API Key');
    await waitFor(() => expect(document.activeElement).toBe(key));
  });

  it('CONTROL: with no name, nothing in the form is focused', async () => {
    openEdit();
    await screen.findByLabelText('API Key');
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement?.closest('[data-field]')).toBeNull();
  });
});
