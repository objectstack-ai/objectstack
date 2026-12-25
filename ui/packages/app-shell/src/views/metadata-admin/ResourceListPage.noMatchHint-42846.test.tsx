// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — a search that matches nothing says so and no more.
 *
 * The list used to add `Click "New" above to create the first Skill.` under
 * `No matches for "…"`, on a list that already held skills. The hint belongs to
 * a list with nothing in it, which still shows it (control).
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// Dynamic imports the page's anchors and editors reach, paid at collection
// rather than inside a case's clocked window.
import '@object-ui/plugin-detail';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const SKILLS = [{ name: 'triage', label: 'Triage desk', _packageId: 'crm' }];
const CLIENT = { list: async (type: string) => (type === 'skill' ? SKILLS : []) };
const entry = (type: string, label: string) => ({ type, label, allowEnvironmentOverlay: false, allowRuntimeCreate: true });

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [entry('skill', 'Skill'), entry('tool', 'Tool')] }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => true }));
vi.mock('../../hooks/useTenancyPosture', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTenancyPosture: () => 'single',
}));

// Imported AFTER the mocks so the page picks them up.
import { MetadataResourceListPage } from './ResourceListPage';
import { tFormat } from './i18n';
import { registerBuiltinAnchors } from './anchors';
import '../../services/builtinComponents';

registerBuiltinAnchors();

afterEach(cleanup);

function mount(type: string) {
  render(
    <MemoryRouter initialEntries={[`/apps/setup/metadata/${type}?scope=environment`]}>
      <Routes>
        <Route path="/apps/:appName/metadata/:type" element={<MetadataResourceListPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('the hint under an empty metadata list (objectstack#42846)', () => {
  it('a search with no match does not offer to create the first item', async () => {
    mount('skill');
    await screen.findByRole('table');
    fireEvent.change(screen.getByTestId('metadata-list-search'), { target: { value: 'zzz' } });

    await waitFor(() =>
      expect(screen.getByText(tFormat('engine.list.emptyQuery', 'en-US', { query: 'zzz' }))).toBeInTheDocument(),
    );
    expect(screen.queryByTestId('metadata-list-empty-hint')).toBeNull();
  });

  it('a list with nothing in it still says how to make the first one (control)', async () => {
    mount('tool');
    await waitFor(() =>
      expect(screen.getByTestId('metadata-list-empty-hint')).toHaveTextContent(
        tFormat('engine.list.createHint', 'en-US', { type: 'AI Tool' }),
      ),
    );
  });
});
