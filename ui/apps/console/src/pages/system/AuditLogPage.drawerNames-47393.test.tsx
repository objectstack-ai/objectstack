/**
 * objectstack#47393 — the audit log's drawer names the tenant, the actor and
 * the record. It prints none of their ids; each one's copy button copies it,
 * also where the record cannot be read. An id the browser would not copy is
 * shown, so it stays within reach.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { ADAPTER } = vi.hoisted(() => {
  const TABLES: Record<string, { label: string; rows: Array<{ id: string; name: string }> }> = {
    sys_organization: { label: 'Organization', rows: [{ id: 'org_mybnotw27jz0lg07', name: 'Northwind Trading' }] },
    sys_user: { label: 'User', rows: [] },
    crm_contact: { label: 'Contact', rows: [{ id: '44FeRe-_oxxNiSca', name: 'Li Mei' }] },
  };
  return {
    ADAPTER: {
      find: async (name: string, params?: { $filter?: { id?: { $in?: string[] } } }) => {
        const data = (TABLES[name]?.rows ?? []).filter((r) => params?.$filter?.id?.$in?.includes(r.id));
        return { data, total: data.length };
      },
      getObjectSchema: async (name: string) =>
        TABLES[name] && { name, label: TABLES[name].label, nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
    },
  };
});

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
}));

import { AuditLogPage } from './AuditLogPage';

const READABLE = {
  id: 'log_1', created_at: '2026-12-31T10:00:00.000Z', action: 'update', object_name: 'crm_contact',
  record_id: '44FeRe-_oxxNiSca', user_id: { id: 'usr_ada_01', name: 'Ada Park' }, tenant_id: 'org_mybnotw27jz0lg07',
};
/** Nothing this row names can be read: the engine kept the actor's bare id. */
const UNREADABLE = {
  id: 'log_2', created_at: '2026-12-31T09:00:00.000Z', action: 'update', object_name: 'crm_contact',
  record_id: 'gone_contact_77', user_id: 'usr_gone_09', tenant_id: 'org_gone_09',
};
/** A sign-in with neither a tenant nor a record. */
const BARE = { id: 'log_3', created_at: '2026-12-31T08:00:00.000Z', action: 'login', object_name: null, record_id: null, user_id: null, tenant_id: null };

let copied: string[];

beforeEach(() => {
  copied = [];
  vi.stubGlobal('navigator', Object.create(navigator, {
    clipboard: { value: { writeText: async (text: string) => void copied.push(text) } },
  }));
  vi.stubGlobal('fetch', vi.fn(async () => {
    const records = [READABLE, UNREADABLE, BARE];
    return new Response(JSON.stringify({ object: 'sys_audit_log', records, total: records.length }), { status: 200 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openRow(index: number): Promise<HTMLElement> {
  render(<MemoryRouter><AuditLogPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(4));
  fireEvent.click(screen.getAllByRole('row')[index + 1]!);
  return screen.findByRole('dialog');
}

/** The part of the drawer under one caption. */
const under = (drawer: HTMLElement, caption: string) => within(drawer).getByText(caption).parentElement as HTMLElement;

async function copyFrom(drawer: HTMLElement, caption: string): Promise<void> {
  const button = within(under(drawer, caption)).getByRole('button', { name: 'Copy record ID' });
  expect(button).toHaveAccessibleDescription(caption);
  await act(async () => {
    fireEvent.click(button);
  });
}

it('names the tenant, the actor and the record, and copies each id', async () => {
  const drawer = await openRow(0);
  await waitFor(() => expect(under(drawer, 'Tenant')).toHaveTextContent('Northwind Trading'));
  await waitFor(() => expect(under(drawer, 'Target record')).toHaveTextContent('Li Mei'));
  expect(under(drawer, 'Actor')).toHaveTextContent('Ada Park');
  for (const id of [READABLE.tenant_id, READABLE.record_id, READABLE.user_id.id]) expect(drawer).not.toHaveTextContent(id);

  for (const caption of ['Tenant', 'Actor', 'Target record']) await copyFrom(drawer, caption);
  expect(copied).toEqual([READABLE.tenant_id, READABLE.user_id.id, READABLE.record_id]);
});

it('says what cannot be read is unavailable, prints no id, and still copies it', async () => {
  const drawer = await openRow(1);
  await waitFor(() => expect(under(drawer, 'Tenant')).toHaveTextContent('Organization · record unavailable'));
  await waitFor(() => expect(under(drawer, 'Actor')).toHaveTextContent('User · record unavailable'));
  await waitFor(() => expect(under(drawer, 'Target record')).toHaveTextContent('Contact · record unavailable'));
  for (const id of [UNREADABLE.tenant_id, UNREADABLE.record_id, UNREADABLE.user_id]) expect(drawer).not.toHaveTextContent(id);

  for (const caption of ['Tenant', 'Actor', 'Target record']) await copyFrom(drawer, caption);
  expect(copied).toEqual([UNREADABLE.tenant_id, UNREADABLE.user_id, UNREADABLE.record_id]);
});

it('a row with no tenant or record shows the dash and offers no copy', async () => {
  const drawer = await openRow(2);
  for (const caption of ['Tenant', 'Target record']) {
    expect(under(drawer, caption)).toHaveTextContent('—');
    expect(within(under(drawer, caption)).queryByRole('button')).toBeNull();
  }
});

it.each([
  ['a page without a clipboard, as over plain http', undefined],
  ['a clipboard the browser refuses', { writeText: async () => { throw new Error('denied'); } }],
])('%s: says the id was not copied and shows it to be selected', async (_how, clipboard) => {
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: clipboard } }));
  const drawer = await openRow(0);
  await copyFrom(drawer, 'Target record');
  const told = within(under(drawer, 'Target record')).getByRole('alert');
  expect(told).toHaveTextContent("The browser didn't copy the ID. Select it here and copy it yourself.");
  expect(within(told).getByText(READABLE.record_id)).toHaveClass('select-all');
  expect(within(under(drawer, 'Target record')).queryByRole('button', { name: 'Copied!' })).toBeNull();
  // Only the one asked for: the other ids stay out of the way.
  expect(within(drawer).getAllByRole('alert')).toHaveLength(1);
  expect(drawer).not.toHaveTextContent(READABLE.user_id.id);
});
