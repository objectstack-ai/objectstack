// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39351 — the view switcher's in-place create card says why a
 * view type is greyed out, with the sentence the create dialog's type card
 * gives (objectui#13141), instead of a bare disabled entry.
 *
 * What is pinned:
 *   - a type the object cannot hold (gallery with no image field, map with no
 *     coordinates, chart with no dataset) is disabled in the type list AND
 *     carries a reason naming what is missing;
 *   - the reason is the dialog's: the same text for the same object;
 *   - a type the object can hold carries none;
 *   - a blocked type that is the card's selected one (the first type offered)
 *     gives its reason under the select, where the trigger cannot.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen, within, act } from '@testing-library/react';
import { MetadataClient } from '@object-ui/data-objectstack';
import { I18nProvider } from '@object-ui/i18n';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

/** No dataset is served: the chart's catalog answers empty, without a network. */
let client: MetadataClient;
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));

import { CreateViewCard, CreateViewDialog, type InPlaceViewRequest } from './CreateViewDialog';

/** Text and a date, nothing a gallery, a map or a chart can bind to. */
const TASK = {
  name: 'pm_task',
  label: 'Task',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
    due_date: { type: 'date', label: 'Due date' },
  },
};

const BLOCKED = ['gallery', 'map', 'chart'] as const;

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));

beforeEach(() => {
  client = new MetadataClient({
    baseUrl: 'http://localhost',
    fetch: (async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
  });
});
afterEach(cleanup);

/** Under a real English provider, so a reason is the sentence a reader gets, interpolation included. */
const withEnglish = (node: React.ReactElement) => (
  <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>{node}</I18nProvider>
);

/** The English bundle is in once the card's own label resolves. */
const englishLoaded = () => screen.findByText('View type');

async function mountCard(availableTypes: string[]) {
  render(withEnglish(
    <CreateViewCard
      objectDef={TASK}
      existingLabels={[]}
      existingKeys={[]}
      availableTypes={availableTypes}
      canCreatePersonal
      canCreateShared={false}
      hasUnsavedConditions={false}
      onCreate={vi.fn(async (_request: InPlaceViewRequest) => true)}
      onBack={vi.fn()}
    />,
  ));
  await englishLoaded();
  await settle();
}

async function openTypeList() {
  fireEvent.keyDown(screen.getByTestId('create-view-card-type'), { key: 'ArrowDown' });
  return screen.findByRole('listbox');
}

/** The reason each type card of the create dialog gives, for the same object. */
async function dialogReasons(): Promise<Record<string, string>> {
  render(withEnglish(
    <CreateViewDialog
      open
      onOpenChange={() => {}}
      objectDef={TASK}
      onCreate={vi.fn(async () => true)}
    />,
  ));
  await screen.findByText('Cards grouped into columns by a single-select field.');
  await settle();
  const out: Record<string, string> = {};
  for (const type of BLOCKED) {
    out[type] = screen.getByTestId(`create-view-type-${type}-text`).textContent ?? '';
  }
  cleanup();
  return out;
}

describe('the in-place create card: a greyed view type says why', () => {
  it('gallery, map and chart are disabled and each names what the object lacks, in the dialog\'s words', async () => {
    const expected = await dialogReasons();
    await mountCard(['grid', 'kanban', ...BLOCKED]);
    const listbox = await openTypeList();
    for (const type of BLOCKED) {
      const option = within(listbox).getByTestId(`create-view-card-type-${type}`);
      expect(option).toHaveAttribute('data-disabled');
      const reason = within(option).getByTestId(`create-view-card-type-${type}-reason`);
      expect(reason.textContent).not.toBe('');
      expect(reason.textContent).toBe(expected[type]);
    }
    // The subject named is the missing binding: an image field, a latitude field.
    expect(within(listbox).getByTestId('create-view-card-type-gallery-reason').textContent).toMatch(/image/i);
    expect(within(listbox).getByTestId('create-view-card-type-map-reason').textContent).toMatch(/latitude/i);
    expect(within(listbox).getByTestId('create-view-card-type-chart-reason').textContent).toMatch(/dataset/i);
  });

  it('a type the object can hold carries no reason and stays selectable', async () => {
    await mountCard(['grid', 'kanban', ...BLOCKED]);
    const listbox = await openTypeList();
    for (const type of ['grid', 'kanban']) {
      const option = within(listbox).getByTestId(`create-view-card-type-${type}`);
      expect(option).not.toHaveAttribute('data-disabled');
      expect(within(option).queryByTestId(`create-view-card-type-${type}-reason`)).toBeNull();
    }
    expect(screen.queryByTestId('create-view-card-type-reason')).toBeNull();
  });

  it('a blocked type the card opens on gives its reason under the select', async () => {
    // Only blocked types are offered, so the card opens on one.
    await mountCard(['gallery', 'map']);
    const reason = screen.getByTestId('create-view-card-type-reason');
    expect(reason.textContent).toMatch(/image/i);
    expect(screen.getByTestId('create-view-card-submit')).toBeDisabled();
  });
});
