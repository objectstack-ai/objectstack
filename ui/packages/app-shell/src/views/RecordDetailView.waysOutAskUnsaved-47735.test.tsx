// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47735 — the record page's own ways out, from a real
 * `RecordDetailView` mount: while a field edited on the page is unsaved, the
 * bar's ✕ and its ↑ ↓ ask the page's question before they drop it. A record
 * that was saved, or never edited, is left with no question.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { MetadataCtx } from '@object-ui/react';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

import { RecordDetailView } from './RecordDetailView';
// Loaded here so its first load is paid during collection, not inside a case's clocked window.
import '@objectstack/formula/eval-permissions';

const LIST = '/apps/demo/crm_lead';
const PAGE = `${LIST}/record/r-1`;
/** The page's own question, by its key: no catalogue is mounted here. */
const QUESTION = 'form.unsavedChanges';
const FIELDS = {
  id: { type: 'text', label: 'Id' },
  name: { type: 'text', label: 'Name' },
  city: { type: 'text', label: 'City' },
  town: { type: 'text', label: 'Town' },
};
const OBJECTS = [{ name: 'crm_lead', label: 'Lead', pluralLabel: 'Leads', fields: FIELDS }];
const FROM_LIST = { from: { pathname: `${LIST}?view=all`, label: 'All leads', siblings: ['r-1', 'r-2'] } };

// City in the highlights strip, where a double click opens the record's edit
// session; Town in the details, where a click edits the one field in place.
const PAGES = [{
  name: 'crm_lead_page', type: 'record', object: 'crm_lead', kind: 'slotted', isDefault: true, regions: [],
  slots: { highlights: { type: 'record:highlights', properties: { fields: ['city'] } } },
}];

const metadata = {
  objects: OBJECTS, pages: PAGES, loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => PAGES, getItem: async () => null, getItemsByType: () => PAGES,
} as never;

const Where = () => {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
};
const where = () => screen.getByTestId('where').textContent;
const confirmSpy = vi.fn((_message?: string) => false);

/** A record the server keeps: a save changes what the next read answers. */
async function openRecord(state?: unknown) {
  const city: Record<string, unknown> = { 'r-1': 'Oslo', 'r-2': 'Rome' };
  const row = (id: string) => ({ id, name: `Record ${id}`, city: city[id], town: 'Ski' });
  const dataSource = {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async (_o: string, id: string) => row(id)),
    create: vi.fn(async (_o: string, values: unknown) => values),
    update: vi.fn(async (_o: string, id: string, values: Record<string, unknown>) => {
      if ('city' in values) city[id] = values.city;
      return row(id);
    }),
    delete: vi.fn(async () => ({})),
    getObjectSchema: async (name: string) => ({ name, fields: FIELDS }),
  };
  render(
    <MemoryRouter initialEntries={[{ pathname: PAGE, state }]}>
      <MetadataCtx.Provider value={metadata}>
        <Routes>
          <Route
            path="/apps/:appName/:objectName/record/:recordId"
            element={<RecordDetailView dataSource={dataSource as never} objects={OBJECTS} onEdit={() => {}} />}
          />
          <Route path="/apps/:appName/:objectName" element={<div data-testid="list" />} />
        </Routes>
        <Where />
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
  await screen.findByText('Oslo', undefined, { timeout: 5000 });
  return dataSource;
}

/** Double-click the city once the page may edit it, and type another one. */
async function typeCity() {
  const input = await waitFor(() => {
    fireEvent.doubleClick(screen.getByText('Oslo'));
    return screen.getByDisplayValue('Oslo');
  }, { timeout: 5000 });
  fireEvent.change(input, { target: { value: 'Bergen' } });
}

const press = (name: string) => act(async () => {
  fireEvent.click(screen.getByRole('button', { name }));
  // The question waits for the press to end.
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields the one macrotask the question waits for
  await new Promise((resolve) => { setTimeout(resolve, 0); });
});

beforeEach(() => {
  confirmSpy.mockReset();
  confirmSpy.mockReturnValue(false);
  vi.stubGlobal('confirm', confirmSpy);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WAYS = [
  ['✕, on a page opened by a direct link', 'Close', undefined, LIST],
  ['✕, on a page a list opened', 'Close', FROM_LIST, `${LIST}?view=all`],
  ['Next record', 'Next record', FROM_LIST, `${LIST}/record/r-2`],
] as const;

describe.each(WAYS)('%s (objectstack#47735)', (_name, button, state, target) => {
  it('asks while a field is unsaved: Cancel keeps the page and the value, OK leaves', async () => {
    await openRecord(state);
    await typeCity();
    await press(button);
    expect(confirmSpy.mock.calls).toEqual([[QUESTION]]);
    expect(where()).toBe(PAGE);
    expect(screen.getByDisplayValue('Bergen')).toBeTruthy();

    confirmSpy.mockReturnValue(true);
    await press(button);
    await waitFor(() => expect(where()).toBe(target));
    expect(confirmSpy).toHaveBeenCalledTimes(2);
  });

  it('asks nothing once the field is saved', async () => {
    const dataSource = await openRecord(state);
    await typeCity();
    await press('Save');
    await waitFor(() => expect(dataSource.update).toHaveBeenCalled());
    await screen.findByText('Bergen', undefined, { timeout: 5000 });
    await press(button);
    await waitFor(() => expect(where()).toBe(target));
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

it('CONTROL: a field edited in place is saved by the press that leaves, so the ✕ asks nothing', async () => {
  const dataSource = await openRecord(FROM_LIST);
  await waitFor(() => expect(document.querySelector('[data-detail-field="town"] button[aria-label="Click to edit"]')).not.toBeNull(), { timeout: 5000 });
  fireEvent.click(document.querySelector('[data-detail-field="town"] button[aria-label="Click to edit"]')!);
  fireEvent.change(await screen.findByDisplayValue('Ski'), { target: { value: 'Moss' } });
  const close = screen.getByRole('button', { name: 'Close' });
  await act(async () => {
    fireEvent.pointerDown(close, { pointerType: 'touch' });
    fireEvent.click(close);
  });
  await waitFor(() => expect(where()).toBe(`${LIST}?view=all`));
  expect(dataSource.update.mock.calls[0].slice(0, 3)).toEqual(['crm_lead', 'r-1', { town: 'Moss' }]);
  expect(confirmSpy).not.toHaveBeenCalled();
});
