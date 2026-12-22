// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36898 — the generic metadata list's 「修改时间」 column and its
 * 「有未发布的改动」 mark, on the real page. The metadata client and the
 * pending-drafts ledger it reads are stubbed. Pinned, each with its control:
 *
 *  - an item served from a stored row shows its time; a code-shipped item an
 *    empty cell, with no error;
 *  - `?sort=-changed` draws newest first, code-shipped items last;
 *  - an item on the `_drafts` ledger is marked, the AI's draft apart from a person's;
 *    an item off the ledger (published) carries no mark.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, cleanup, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { formatDateTime, setDisplayTimeZone } from '@object-ui/core';
// Dynamic imports the page's anchors and editors reach, paid at collection
// rather than inside a case's clocked window.
import '@object-ui/plugin-detail';
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';

const ITEMS: Record<string, unknown>[] = [
  { name: 'shipped', label: 'Shipped', _packageId: 'crm' },
  { name: 'by_person', label: 'By person', _packageId: 'crm' },
  { name: 'by_ai', label: 'By AI', _packageId: 'crm' },
];
const CHANGED_AT = { by_person: '2026-11-20T08:00:00Z', by_ai: '2026-11-24T10:15:00Z' };
const DRAFT_CHANGES: Record<string, unknown[]> = {
  by_person: [{ path: ['label'], by: 'studio', actor: 'u1', at: '2026-11-24T09:00:00Z' }],
  by_ai: [{ path: ['label'], by: 'copilot', actor: 'u1', at: '2026-11-24T09:30:00Z' }],
};

const CLIENT = {
  list: async (type: string) => (type === 'skill' ? ITEMS : []),
  listResponse: async (type: string) =>
    type === 'skill' ? { items: ITEMS, changedAt: CHANGED_AT } : { items: [] },
  listDrafts: async () => ledger.entries,
  getDraft: async (_type: string, name: string) => ({ type: 'skill', name, item: {}, draftChanges: DRAFT_CHANGES[name] }),
};
const SKILL_ENTRY = { type: 'skill', label: 'Skill', allowEnvironmentOverlay: false, allowRuntimeCreate: true };

const ledger = vi.hoisted(() => ({ entries: [] as Array<{ type: string; name: string; packageId: string | null }> }));

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [SKILL_ENTRY] }),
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
import { registerBuiltinAnchors } from './anchors';
import '../../services/builtinComponents';

registerBuiltinAnchors();

afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
  ledger.entries = [];
});

function mount(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/apps/setup/metadata/skill?scope=environment${search}`]}>
      <Routes>
        <Route path="/apps/:appName/metadata/:type" element={<MetadataResourceListPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The row of an item: its test id sits on the row's identity cell (objectstack#36897, the grid's table). */
const rowOf = (name: string) => screen.getByTestId(`metadata-row-${name}`).closest('tr') as HTMLElement;
const findRowOf = async (name: string) => (await screen.findByTestId(`metadata-row-${name}`)).closest('tr') as HTMLElement;
const cellOf = (name: string) => within(rowOf(name)).getByTestId('metadata-changed-cell');

describe('the 「修改时间」 column (objectstack#36898)', () => {
  it('an item with a stored row shows its time; a code-shipped item an empty cell', async () => {
    mount();
    await screen.findByRole('table');
    expect(await screen.findByRole('columnheader', { name: 'Modified' })).toBeInTheDocument();
    const time = await within(rowOf('by_ai')).findByText(
      formatDateTime(CHANGED_AT.by_ai, { style: 'compact', locale: 'en-US' }).replace(/\s+/g, ' '),
    );
    expect(time.closest('time')).toHaveAttribute('dateTime', CHANGED_AT.by_ai);
    expect(cellOf('shipped').querySelector('time')).toBeNull();
  });

  it('objectstack#42972 — a list already on screen moves to the workspace zone when it arrives', async () => {
    mount();
    await within(await findRowOf('by_ai')).findByText('Nov 24, 2026 10:15 am');
    act(() => setDisplayTimeZone('Asia/Shanghai'));
    expect(within(rowOf('by_ai')).getByText('Nov 24, 2026 6:15 pm')).toBeInTheDocument();
  });

  it('`?sort=-changed` draws newest first, the code-shipped item last', async () => {
    mount('&sort=-changed');
    await within(await findRowOf('by_ai')).findByText(/2026/);
    const order = screen
      .getAllByTestId(/^metadata-row-(?!api-name$|source$|lock$)/)
      .map((cell) => cell.getAttribute('data-testid'));
    expect(order).toEqual(['metadata-row-by_ai', 'metadata-row-by_person', 'metadata-row-shipped']);
  });

  it('objectstack#36897 — a click on the Modified header sorts by it: oldest first, the code-shipped item still last', async () => {
    mount();
    await within(await findRowOf('by_ai')).findByText(/2026/);
    fireEvent.click(screen.getByRole('columnheader', { name: 'Modified' }));
    await vi.waitFor(() =>
      expect(
        screen.getAllByTestId(/^metadata-row-(?!api-name$|source$|lock$)/).map((cell) => cell.getAttribute('data-testid')),
      ).toEqual(['metadata-row-by_person', 'metadata-row-by_ai', 'metadata-row-shipped']),
    );
  });
});

describe('the 「有未发布的改动」 mark (objectstack#36898)', () => {
  it('marks each item on the ledger, the AI\'s draft apart from a person\'s', async () => {
    ledger.entries = [
      { type: 'skill', name: 'by_person', packageId: 'crm' },
      { type: 'skill', name: 'by_ai', packageId: 'crm' },
    ];
    mount();
    await screen.findByRole('table');
    const ai = await within(cellOf('by_ai')).findByTestId('metadata-draft-mark');
    await vi.waitFor(() => expect(ai).toHaveAttribute('data-draft-by', 'ai'));
    expect(ai).toHaveTextContent('Unpublished AI changes');
    const person = within(cellOf('by_person')).getByTestId('metadata-draft-mark');
    expect(person).toHaveAttribute('data-draft-by', 'human');
    expect(person).toHaveTextContent('Unpublished changes');
    expect(within(cellOf('shipped')).queryByTestId('metadata-draft-mark')).toBeNull();
  });

  it('an item off the ledger — published — carries no mark (control)', async () => {
    mount();
    await screen.findByRole('table');
    await within(rowOf('by_ai')).findByText(/2026/);
    expect(screen.queryByTestId('metadata-draft-mark')).toBeNull();
  });
});
