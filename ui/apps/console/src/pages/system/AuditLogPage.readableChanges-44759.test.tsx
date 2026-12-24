/**
 * The audit browser says what a row changed in words, and draws the caller's
 * address only where the ledger records one (objectstack#44759).
 *
 * The transport is stubbed at the seams the page reads through: the console's
 * metadata cache, the data source a reference is named from, and `fetch` for
 * the ledger's rows.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { ADAPTER, OBJECTS } = vi.hoisted(() => {
  const OBJECTS = [
    { name: 'sys_audit_log', label: 'Audit Log' },
    { name: 'sys_user', label: 'User', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'crm_account', label: 'Account', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
    {
      name: 'crm_deal',
      label: 'Deal',
      nameField: 'title',
      fields: {
        title: { type: 'text', label: 'Title' },
        owner_id: { type: 'lookup', label: 'Owner', reference: 'sys_user' },
        team: { type: 'user', label: 'Team', multiple: true },
        account: { type: 'lookup', label: 'Account', reference: 'crm_account' },
        stage: {
          type: 'select',
          label: 'Stage',
          options: [{ value: 'won', label: 'Closed won' }, { value: 'open', label: 'In negotiation' }],
        },
        signed: { type: 'boolean', label: 'Signed' },
        total: { type: 'formula', label: 'Total' },
        search_key: { type: 'text', label: 'Search key', hidden: true },
        updated_at: { type: 'datetime', label: 'Last modified' },
      },
    },
  ];
  // The only records this reader's own read answers: `u_gone` is not among them.
  const RECORDS: Record<string, Array<Record<string, unknown>>> = {
    sys_user: [{ id: 'u_ada', name: 'Ada Lovelace' }, { id: 'u_mei', name: 'Mei Lin' }],
    crm_account: [{ id: 'acc_1', name: 'Northwind' }],
  };
  return {
    OBJECTS,
    ADAPTER: {
      find: async (object: string) => ({ data: RECORDS[object] ?? [] }),
      findOne: async () => null,
      getObjectSchema: async (name: string) => OBJECTS.find((o) => o.name === name),
    },
  };
});

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
  useMetadata: () => ({ objects: OBJECTS, getTypeStatus: () => 'ready' }),
}));

// Imported after the mocks so the page picks them up.
import { AuditLogPage } from './AuditLogPage';

const row = (id: string, over: Record<string, unknown>) => ({
  id, created_at: '2026-12-24T10:00:00.000Z', object_name: 'crm_deal', record_id: 'd1', user_id: null,
  ip_address: null, user_agent: null, old_value: null, new_value: null, ...over,
});
const json = JSON.stringify;

const LEDGER = [
  row('upd', {
    action: 'update',
    old_value: json({ owner_id: null, team: ['u_ada'], account: 'acc_1', stage: 'open', title: 'Pilot', signed: false, total: 1, search_key: 'plt', updated_at: 'a', legacy_code: 'A-1' }),
    new_value: json({ owner_id: 'u_ada', team: ['u_ada', 'u_mei'], account: null, stage: 'won', title: 'Rollout', signed: true, total: 2, search_key: 'rlt', updated_at: 'b', legacy_code: 'B-2' }),
  }),
  row('crt', { action: 'create', new_value: json({ id: 'd1', title: 'Pilot', stage: 'open', owner_id: 'u_mei', account: null }) }),
  row('del', { action: 'delete', old_value: json({ id: 'd1', title: 'Pilot', stage: 'open' }) }),
  row('gone', { action: 'update', old_value: json({ owner_id: 'u_gone' }), new_value: json({ owner_id: 'u_ada' }) }),
  row('cut', {
    action: 'update',
    old_value: json({ title: 'Pilot' }),
    new_value: json({ title: { $truncated: { bytes: 90112, sha256: '9f86d0' } } }),
  }),
  row('stamp', { action: 'update', old_value: json({ updated_at: 'a' }), new_value: json({ updated_at: 'b' }) }),
  row('withheld', { action: 'update', old_value: undefined, new_value: undefined }),
  row('login', { action: 'login', object_name: 'sys_user', record_id: 'u_ada', ip_address: '203.0.113.7' }),
  row('login_none', { action: 'login', object_name: 'sys_user', record_id: 'u_ada' }),
];

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(json({ object: 'sys_audit_log', records: LEDGER }), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const bodyRow = (id: string): HTMLElement =>
  screen.getAllByRole('row').slice(1)[LEDGER.findIndex((r) => r.id === id)]!;

async function openPage(): Promise<void> {
  render(<MemoryRouter><AuditLogPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(LEDGER.length + 1));
}

async function openDrawer(id: string): Promise<HTMLElement> {
  await openPage();
  await act(async () => { fireEvent.click(bodyRow(id)); });
  return screen.findByRole('dialog');
}

/** Each changed field of the drawer as "label: before → after" (a missing side is left out). */
function linesOf(dialog: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of dialog.querySelectorAll('[data-audit-field]')) {
    const sides = [...line.querySelectorAll('[data-audit-side]')].map((side) =>
      (side.textContent ?? '').replace(/^(Before|After): /, ''));
    out[line.querySelector('dt')!.textContent!] = sides.join(' → ');
  }
  return out;
}

describe('AuditLogPage — a data change reads in the record history’s words (objectstack#44759)', () => {
  it('an update names each field by label, a person and a record by name, a select value by its label', async () => {
    const dialog = await openDrawer('upd');
    await waitFor(() => expect(linesOf(dialog)).toMatchObject({ Owner: '— → Ada Lovelace' }));
    await waitFor(() => expect(linesOf(dialog)).toEqual({
      Owner: '— → Ada Lovelace',
      Team: 'Ada Lovelace → Ada LovelaceMei Lin',
      Account: 'Northwind → —',
      Stage: 'In negotiation → Closed won',
      Title: 'Pilot → Rollout',
      Signed: 'No → Yes',
      // Removed from the object since: its API name and its stored text.
      legacy_code: 'A-1 → B-2',
    }));
  });

  it('the stored JSON is behind a closed disclosure, whole', async () => {
    const dialog = await openDrawer('upd');
    expect(dialog.querySelector('pre')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change payload JSON' }));
    const [before, after] = [...dialog.querySelectorAll('pre')].map((pre) => JSON.parse(pre.textContent!));
    expect(before).toEqual(JSON.parse(LEDGER[0]!.old_value as string));
    expect(after).toEqual(JSON.parse(LEDGER[0]!.new_value as string));
  });

  it('a create lists what was set and a delete what was lost, the same way', async () => {
    const created = await openDrawer('crt');
    await waitFor(() => expect(linesOf(created)).toEqual({ Title: 'Pilot', Stage: 'In negotiation', Owner: 'Mei Lin' }));
    cleanup();
    expect(linesOf(await openDrawer('del'))).toEqual({ Title: 'Pilot', Stage: 'In negotiation' });
  });

  it('a person this reader’s own read does not answer is not named', async () => {
    const dialog = await openDrawer('gone');
    await waitFor(() => expect(linesOf(dialog)).toEqual({ Owner: 'User · record unavailable → Ada Lovelace' }));
  });

  it('a value the ledger cut short reads as its mark', async () => {
    expect(linesOf(await openDrawer('cut'))).toEqual({
      Title: 'Pilot → {"$truncated":{"bytes":90112,"sha256":"9f86d0"}}',
    });
  });

  it('a payload with no line to draw shows its JSON at once', async () => {
    const dialog = await openDrawer('stamp');
    expect(linesOf(dialog)).toEqual({});
    expect(dialog.querySelectorAll('pre')).toHaveLength(2);
  });

  it('withheld values stay withheld: the notice, no line and no JSON', async () => {
    const dialog = await openDrawer('withheld');
    expect(within(dialog).getByTestId('audit-values-not-shown')).toBeInTheDocument();
    expect(linesOf(dialog)).toEqual({});
    expect(dialog.querySelector('pre')).toBeNull();
    expect(within(dialog).queryByTestId('audit-stored-json-toggle')).toBeNull();
  });
});

describe('AuditLogPage — the address is drawn only where the ledger records one (objectstack#44759)', () => {
  it('the list has no address column, and the sign-in row carries its address', async () => {
    await openPage();
    expect(screen.queryByRole('columnheader', { name: 'IP Address' })).toBeNull();
    expect(within(bodyRow('login')).getByTestId('audit-row-address').textContent).toBe('IP Address: 203.0.113.7');
    for (const id of ['upd', 'crt', 'del', 'login_none']) {
      expect(within(bodyRow(id)).queryByTestId('audit-row-address'), id).toBeNull();
    }
  });

  it.each([
    ['upd', null],
    ['login', 'IP Address203.0.113.7'],
    ['login_none', 'IP Address—'],
  ])('%s: the drawer’s address cell reads %s', async (id, text) => {
    const dialog = await openDrawer(id);
    expect(within(dialog).queryByTestId('audit-address')?.textContent ?? null).toBe(text);
  });
});
