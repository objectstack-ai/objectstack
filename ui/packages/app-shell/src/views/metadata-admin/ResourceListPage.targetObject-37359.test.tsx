// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37359 — the import wizard's Manage opens the mapping list
 * narrowed to one object (`?targetObject=`). The real page runs, in the
 * environment scope (every package's rows); only the metadata client is stubbed. Pinned, each with its control:
 *
 *  - the mapping list with `targetObject` shows that object's mappings only,
 *    under a chip naming the object;
 *  - the chip's × shows every object again and drops the param;
 *  - a type whose rows name no object is not narrowed and draws no chip.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import '@object-ui/plugin-detail';
import '@objectstack/lint';

const MAPPINGS: Record<string, unknown>[] = [
  { name: 'lead_suppliers', label: 'Lead suppliers', targetObject: 'crm_lead', fieldMapping: [] },
  { name: 'lead_fair', label: 'Lead fair', targetObject: 'crm_lead', fieldMapping: [] },
  { name: 'account_feed', label: 'Account feed', targetObject: 'crm_account', fieldMapping: [] },
];
const SKILLS: Record<string, unknown>[] = [
  { name: 'triage', label: 'Triage desk' },
  { name: 'billing', label: 'Billing' },
];

const CLIENT = { list: async (type: string) => (type === 'mapping' ? MAPPINGS : type === 'skill' ? SKILLS : []) };
const ENTRIES = [
  { type: 'mapping', label: 'Field Mapping', allowEnvironmentOverlay: false, allowRuntimeCreate: true },
  { type: 'skill', label: 'Skill', allowEnvironmentOverlay: false, allowRuntimeCreate: true },
];

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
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

import { MetadataResourceListPage } from './ResourceListPage';
import { registerBuiltinAnchors } from './anchors';
import '../../services/builtinComponents';

registerBuiltinAnchors();

afterEach(() => {
  cleanup();
});

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function mount(at: string) {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/apps/:appName/metadata/:type" element={<MetadataResourceListPage />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

async function rowNames(): Promise<string[]> {
  await screen.findByRole('table');
  return screen
    .getAllByTestId(/^metadata-row-(?!api-name$|source$|lock$)/)
    .map((el) => el.getAttribute('data-testid')!.replace('metadata-row-', ''))
    .sort();
}

describe('the mapping list narrowed to one object (objectstack#37359)', () => {
  it('shows that object’s mappings under a chip naming it', async () => {
    mount('/apps/setup/metadata/mapping?scope=environment&targetObject=crm_lead');
    await waitFor(async () => expect(await rowNames()).toEqual(['lead_fair', 'lead_suppliers']));
    expect(screen.getByTestId('metadata-list-target-object')).toHaveTextContent('crm_lead');
  });

  it('the chip’s × shows every object again and drops the param', async () => {
    mount('/apps/setup/metadata/mapping?scope=environment&targetObject=crm_lead');
    fireEvent.click(await screen.findByTestId('metadata-list-target-object'));
    await waitFor(async () => expect(await rowNames()).toEqual(['account_feed', 'lead_fair', 'lead_suppliers']));
    expect(screen.getByTestId('location').textContent).toBe('/apps/setup/metadata/mapping?scope=environment');
    expect(screen.queryByTestId('metadata-list-target-object')).not.toBeInTheDocument();
  });

  it('control: without the param every mapping is listed and no chip is drawn', async () => {
    mount('/apps/setup/metadata/mapping?scope=environment');
    await waitFor(async () => expect(await rowNames()).toEqual(['account_feed', 'lead_fair', 'lead_suppliers']));
    expect(screen.queryByTestId('metadata-list-target-object')).not.toBeInTheDocument();
  });

  it('a type whose rows name no object is not narrowed and draws no chip', async () => {
    mount('/apps/setup/metadata/skill?scope=environment&targetObject=crm_lead');
    await waitFor(async () => expect(await rowNames()).toEqual(['billing', 'triage']));
    expect(screen.queryByTestId('metadata-list-target-object')).not.toBeInTheDocument();
  });
});
