// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47294 — an item that has only a draft is in its type's list,
 * marked as not published, and opens from there. The list read answers
 * published items only, so such an item was on the pending-drafts ledger and
 * nowhere on the page, which said that the package had none. One list page
 * draws every type, so the types here stand for all of them.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import '@objectstack/spec/identity';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';

const PKG = 'com.acme.leave';
// Up for the whole file: the page's customization reads may come after a case.
vi.stubGlobal('fetch', async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } }));
const AREA: MetadataAreaHost = { packageId: PKG, readOnly: false, basePath: `/studio/${PKG}/metadata` };

interface LedgerRow {
  type: string;
  name: string;
  packageId: string | null;
  updatedAt?: string | null;
}
const server = {
  published: [] as Array<Record<string, unknown>>,
  drafts: [] as LedgerRow[],
  bodies: {} as Record<string, Record<string, unknown>>,
  ledger: null as Promise<LedgerRow[]> | null,
};
const CLIENT = {
  list: async (type: string) => (type === 'form' || type === 'report' ? server.published : []),
  listResponse: async () => ({ items: server.published, changedAt: {} }),
  listDrafts: async () => server.ledger ?? server.drafts,
  getDraft: async (type: string, name: string) => ({ type, name, item: { ...server.bodies[name], _draft: true } }),
};
const ENTRIES = ['form', 'report'].map((type) => ({
  type,
  label: type,
  domain: 'ui',
  allowEnvironmentOverlay: true,
  allowRuntimeCreate: true,
}));

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

import { MetadataResourceListPage } from './ResourceListPage';
import { t, tFormat, translateMetadataType } from './i18n';
import { emitMetadataRefresh } from '../../assistant/assistantBus';

const mount = (type = 'form') =>
  render(
    <MemoryRouter initialEntries={[`/${type}`]}>
      <MetadataAreaHostContext.Provider value={AREA}>
        <Routes>
          <Route path="/:type" element={<MetadataResourceListPage />} />
        </Routes>
      </MetadataAreaHostContext.Provider>
    </MemoryRouter>,
  );
const rowOf = async (name: string) => (await screen.findByTestId(`metadata-row-${name}`)).closest('tr') as HTMLElement;
const emptyText = (type: string) =>
  tFormat('engine.list.emptyType', 'en-US', { type: translateMetadataType(type, 'en-US', type) });
const draft = (type: string, name: string, over: Partial<LedgerRow> = {}): LedgerRow => ({ type, name, packageId: PKG, ...over });

beforeEach(() => {
  server.published = [];
  server.drafts = [];
  server.bodies = {};
  server.ledger = null;
});
afterEach(cleanup);

describe('an item with only a draft (objectstack#47294)', () => {
  it.each(['form', 'report'])('is in the %s list, marked as not published, and opens in its package', async (type) => {
    server.drafts = [draft(type, 'leave_form', { updatedAt: '2026-12-30T10:00:00Z' })];
    server.bodies = { leave_form: { label: 'Leave form' } };
    mount(type);
    const row = await rowOf('leave_form');
    expect(within(row).getByText('Leave form')).toBeInTheDocument();
    const mark = within(row).getByTestId('metadata-draft-mark');
    expect(mark).toHaveTextContent(t('engine.studio.unpublished', 'en-US'));
    expect(row.querySelector('time')).toHaveAttribute('dateTime', '2026-12-30T10:00:00Z');
    expect(row.querySelector('a')?.getAttribute('href')).toContain(`leave_form?package=${PKG}`);
    expect(screen.queryByText(emptyText(type))).toBeNull();
  });

  it('is one row beside a published item, whose own draft stays a mark on its row', async () => {
    server.published = [{ name: 'shown', label: 'Shown', _packageId: PKG }];
    server.drafts = [draft('form', 'shown'), draft('forms', 'fresh')];
    server.bodies = { shown: { label: 'Shown, edited' }, fresh: { label: 'Fresh' } };
    mount();
    expect(within(await rowOf('fresh')).getByTestId('metadata-draft-mark')).toHaveAttribute('data-unpublished', 'true');
    const shown = await rowOf('shown');
    expect(screen.getAllByTestId('metadata-row-shown')).toHaveLength(1);
    expect(within(shown).getByText('Shown')).toBeInTheDocument();
    expect(within(shown).getByTestId('metadata-draft-mark')).toHaveTextContent(t('engine.list.draftMark.human', 'en-US'));
  });

  it("another package's or another type's draft is not in the list", async () => {
    server.drafts = [draft('form', 'elsewhere', { packageId: 'com.other.app' }), draft('dashboard', 'board')];
    mount();
    expect(await screen.findByText(emptyText('form'))).toBeInTheDocument();
    expect(screen.queryByTestId('metadata-row-elsewhere')).toBeNull();
    expect(screen.queryByTestId('metadata-row-board')).toBeNull();
  });

  it('"none" is not said before the drafts are read', async () => {
    let answer: (rows: LedgerRow[]) => void = () => {};
    server.ledger = new Promise((resolve) => (answer = resolve));
    server.bodies = { leave_form: { label: 'Leave form' } };
    mount();
    await act(async () => {});
    expect(screen.queryByText(emptyText('form'))).toBeNull();
    await act(async () => answer([draft('form', 'leave_form')]));
    expect(await rowOf('leave_form')).toBeInTheDocument();
  });

  it('leaves when the draft is discarded, and is an ordinary row once it is published', async () => {
    server.drafts = [draft('form', 'dropped'), draft('form', 'sent')];
    server.bodies = { dropped: { label: 'Dropped' }, sent: { label: 'Sent' } };
    mount();
    await rowOf('dropped');
    server.drafts = [];
    server.published = [{ name: 'sent', label: 'Sent', _packageId: PKG }];
    act(() => emitMetadataRefresh());
    await vi.waitFor(() => expect(screen.queryByTestId('metadata-row-dropped')).toBeNull());
    expect(within(await rowOf('sent')).queryByTestId('metadata-draft-mark')).toBeNull();
  });
});
