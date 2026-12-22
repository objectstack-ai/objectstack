// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42972 — four Studio times name a moment by the workspace's clock,
 * not the browser's: a protection-audit entry, an external datasource's catalog
 * snapshot, when a listed metadata item changed, and when the permission matrix
 * was last saved. objectstack#43098 — so does an entry of the History tab
 * beside the audit log.
 *
 * The browser here is in UTC, the zone the suite runs in; the workspace is in
 * Shanghai, where {@link INSTANT} falls on the next day.
 */

import '@testing-library/jest-dom/vitest';
// Loaded here so a case's clock does not pay for the source's dynamic imports.
import '@objectstack/spec/kernel';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { formatDateTimeCompactParts, setDisplayTimeZone } from '@object-ui/core';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import type { MetadataClient } from '@object-ui/data-objectstack';

const EAST = 'Asia/Shanghai';
/** Monday 21:04 in the browser, Tuesday 05:04 in the workspace. */
const INSTANT = '2026-12-21T21:04:05.000Z';

const catalog = vi.hoisted(() => ({ snapshotAt: '' as string | undefined }));
vi.mock('./external/api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  refreshCatalog: async () => ({ datasource: 'warehouse', snapshotAt: catalog.snapshotAt, tables: [] }),
  listRemoteTables: async () => [],
}));

const SET = { name: 'sales_perms', label: 'Sales', objects: { a_account: { allowRead: true } }, fields: {} };
const matrixClient = {
  layered: async () => ({ effective: SET, code: null, overlay: null, overlayScope: null }),
  getDraft: async () => null,
  withPreviewDrafts() {
    return this;
  },
  list: async (type: string) => (type === 'object' ? [{ item: { name: 'a_account' } }] : []),
  get: async () => null,
  save: async (_type: string, _name: string, payload: unknown) => payload,
};
vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => matrixClient,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: true }],
  }),
}));
vi.mock('./AssignedUsersSection', () => ({ AssignedUsersSection: () => null }));

import { AuditPanel } from '../item-tools/AuditPanel';
import { HistoryPanel } from '../item-tools/ResourceHistoryPage';
import { ExternalDatasourcePanel } from './external/ExternalDatasourcePanel';
import { ListChangedCell } from './ListChangedCell';
import { PermissionMatrixEditPage } from './PermissionMatrixEditor';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setDisplayTimeZone(undefined);
});

function session(timezone: string | undefined, node: React.ReactNode) {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale: 'en-US', timezone }}>{node}</LocalizationProvider>
    </I18nProvider>
  );
}

const norm = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const auditClient = (...times: string[]) =>
  ({
    audit: async () => ({
      events: times.map((occurredAt, i) => ({
        id: `a_${i}`,
        occurredAt,
        actor: `actor_${i}`,
        operation: 'save',
        outcome: 'allowed',
        code: null,
        lockState: 'none',
        lockOverridden: false,
        note: null,
      })),
    }),
  }) as unknown as MetadataClient;

describe('Studio times in the workspace zone (objectstack#42972)', () => {
  it('rig: the browser is not in the workspace zone', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('UTC');
    expect(new Date(INSTANT).getHours()).toBe(21);
  });

  it('an audit entry; one with no time is empty, one that is not a time is shown as it came', async () => {
    const client = auditClient(INSTANT, '', 'some day');
    const view = render(session(undefined, <AuditPanel type="object" name="a" client={client} />));
    const timeOf = (actor: string) => norm(screen.getByText(actor).closest('tr')!.querySelector('td'));
    await screen.findByText('actor_0');
    // Drawn before the served zone arrived, then again in it.
    expect(timeOf('actor_0')).toBe('12/21/2026, 9:04:05 PM');
    view.rerender(session(EAST, <AuditPanel type="object" name="a" client={client} />));
    expect(timeOf('actor_0')).toBe('12/22/2026, 5:04:05 AM');
    expect(timeOf('actor_1')).toBe('');
    expect(timeOf('actor_2')).toBe('some day');
  });

  it('a History entry reads as the audit entry beside it; one with no time has none, one that is not a time is shown as it came', async () => {
    const stamps = [INSTANT, Date.parse(INSTANT), undefined, 'some day'];
    const client = {
      history: async () => ({
        events: stamps.map((ts, i) => ({ seq: 10 - i, op: 'save', message: `note_${i}`, version: 10 - i, ts })),
      }),
    } as never;
    const panel = <HistoryPanel type="object" name="a" client={client} />;
    const view = render(session(undefined, panel));
    const timeOf = (note: string) => norm(screen.getByText(note).parentElement!.querySelector('span.ml-auto'));
    await screen.findByText('note_0');
    // Drawn before the served zone arrived, then again in it.
    expect(timeOf('note_0')).toBe('12/21/2026, 9:04:05 PM');
    view.rerender(session(EAST, panel));
    expect(timeOf('note_0')).toBe('12/22/2026, 5:04:05 AM');
    expect(timeOf('note_1')).toBe('12/22/2026, 5:04:05 AM');
    expect(timeOf('note_2')).toBe('');
    expect(timeOf('note_3')).toBe('some day');
  });

  it.each([
    ['a time', INSTANT, 'snapshot 12/22/2026, 5:04:05 AM'],
    ['not a time', 'some day', 'snapshot some day'],
    ['no time', undefined, null],
  ])('the catalog snapshot of an external datasource: %s', async (_name, snapshotAt, face) => {
    catalog.snapshotAt = snapshotAt;
    render(session(EAST, <ExternalDatasourcePanel datasource="warehouse" schemaMode="external" />));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^refresh catalog$/i }));
    });
    const line = screen.queryByText(/^snapshot/);
    expect(line && norm(line)).toBe(face);
  });

  it('when a listed item changed, as a datetime cell writes it; empty for no time or none that parses', () => {
    // The cell is drawn by a page inside the session, so the zone is there before it.
    setDisplayTimeZone(EAST);
    const cell = (changedAt: string | undefined) => {
      render(<ListChangedCell changedAt={changedAt} draft={null} locale="en-US" />);
      const time = screen.getByTestId('metadata-changed-cell').querySelector('time');
      cleanup();
      return time && norm(time);
    };
    expect(cell(INSTANT)).toBe('Dec 22, 2026 5:04 am');
    expect(cell(undefined)).toBeNull();
    expect(cell('some day')).toBeNull();
  });

  it('when the permission matrix was saved, still in hours and minutes; nothing before a save', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(INSTANT) });
    render(
      session(
        EAST,
        <MemoryRouter>
          <PermissionMatrixEditPage type="permission" name="sales_perms" packageId="app.a" />
        </MemoryRouter>,
      ),
    );
    const row = (await screen.findByText('a_account')).closest('tr')!;
    expect(screen.queryByTestId('perm-saved-at')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'None' }));
    // The door saves by itself 1.5s after the last edit.
    const saved = await screen.findByTestId('perm-saved-at', {}, { timeout: 4000 });
    expect(norm(saved)).toBe('Saved 05:04 AM');
    // The same clock a `datetime` cell reads for that moment.
    expect(formatDateTimeCompactParts(INSTANT, { locale: 'en-US' })!.time.replace(/\s+/g, ' ')).toBe('5:04 am');
  });
});
