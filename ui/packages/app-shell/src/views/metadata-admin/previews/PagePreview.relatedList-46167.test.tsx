// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46167 — a related list on a record page, in Studio's page editor.
 *
 * The preview bound a sample record and no data source, so the list fell back
 * to fetching `/<object>?filter[…]` off the console's own origin and drew
 * "Couldn't load records" as soon as the object had a record.
 *
 * The canvas, Preview, the record context and every block are real; the adapter
 * and the two endpoints `PagePreview` reads are doubles. Pinned, on both faces:
 * the sample record's rows are drawn, read as the record page reads them; with
 * no sample nothing is read; and no block writes, whether it reads the record
 * context's data source, the shell's, or neither.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
// Registers the `record:*` blocks and the form, which the page resolves
// through the registry.
import '@object-ui/plugin-detail';
import '@object-ui/plugin-form';
import '../../record-attachments-renderer';
// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const current = vi.hoisted(() => ({ adapter: null as any }));
vi.mock('../../../providers/AdapterProvider', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../providers/AdapterProvider')>();
  return { ...mod, useAdapter: () => current.adapter };
});

import { PagePreview } from './PagePreview';
import {
  ADAPTER_READS,
  CONTRACT_MEMBERS,
  CanvasWriteRefusedError,
  readOnlyCanvasSource,
} from './readOnlyCanvasDataSource';

const VENDOR = {
  name: 'vendor',
  label: 'Vendor',
  fields: { name: { type: 'text', label: 'Name' } },
};
const RECEIPT = {
  name: 'receipt',
  label: 'Receipt',
  pluralLabel: 'Receipts',
  nameField: 'number',
  fields: {
    number: { type: 'text', label: 'Number' },
    vendor: { type: 'lookup', label: 'Vendor', reference: 'vendor' },
  },
};
const SAMPLE = { id: 'v1', name: 'Harbor Paper' };
const RECEIPTS = [
  { id: 'r1', number: 'RC-1001', vendor: 'v1' },
  { id: 'r2', number: 'RC-1002', vendor: 'v1' },
];

const RELATED = {
  type: 'record:related_list',
  properties: { objectName: 'receipt', relationshipField: 'vendor', columns: ['number'], title: 'Receipts' },
};
const withAdd = (properties: Record<string, unknown>) => ({
  type: 'record:related_list',
  properties: { ...properties, add: { picker: { object: 'receipt' } } },
});

const page = (components: unknown[], extra: Record<string, unknown> = {}) => ({
  name: 'vendor_page',
  label: 'Vendor page',
  type: 'record',
  object: 'vendor',
  kind: 'full',
  regions: [{ name: 'main', components }],
  ...extra,
});

/** Every write the source's own table names, each a spy on the adapter. */
const WRITES = Object.entries(CONTRACT_MEMBERS)
  .filter(([, kind]) => kind === 'write')
  .map(([name]) => name);

function makeAdapter() {
  const adapter: Record<string, any> = {
    find: vi.fn(async (object: string) =>
      object === 'receipt' ? { data: RECEIPTS, total: RECEIPTS.length }
        : object === 'vendor' ? { data: [SAMPLE], total: 1 }
          : object === 'sys_attachment'
            ? { data: attachments, total: attachments.length }
            : { data: [], total: 0 }),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (name: string) => (name === 'receipt' ? RECEIPT : name === 'vendor' ? vendorDef : { name, fields: {} })),
    getClient: vi.fn(() => ({ data: {} })),
  };
  for (const name of WRITES) adapter[name] = vi.fn(async () => ({}));
  return adapter;
}

/** What the page asked of the browser's `fetch`, method and address. */
let fetched: string[];
let samples: unknown[];
let attachments: unknown[];
let vendorDef: Record<string, unknown>;

beforeEach(() => {
  current.adapter = makeAdapter();
  fetched = [];
  samples = [SAMPLE];
  attachments = [{ id: 'a1', file_id: 'f1', file_name: 'invoice.pdf', uploaded_by: 'u1' }];
  vendorDef = VENDOR;
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    fetched.push(`${(init?.method ?? 'GET').toUpperCase()} ${url}`);
    const reply = (body: unknown) => ({ headers: new Headers(), ok: true, status: 200, json: async () => body }) as any;
    if (url.startsWith('/api/v1/meta/object/vendor')) return reply({ item: vendorDef });
    if (url.startsWith('/api/v1/data/vendor')) return reply({ records: samples });
    return reply({});
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FACES = [
  ['the Design canvas', true],
  ['Preview', false],
] as const;

/** Everything observed is in view: the reference rail reads only when it is. */
class InViewObserver {
  constructor(private seen: (records: { isIntersecting: boolean }[]) => void) {}
  observe() { this.seen([{ isIntersecting: true }]); }
  unobserve() {}
  disconnect() {}
}

/** Where the editor is: a press that navigates changes it. */
function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>;
}

function renderPage(draft: Record<string, unknown>, editing: boolean) {
  // The shell's own provider, as the console mounts it over Studio: the REAL
  // adapter, writes included. The language pack is the console's too, so a
  // count reads in the plural form the pack gives it.
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <SchemaRendererProvider dataSource={current.adapter}>
          <PagePreview
            type="page"
            name="vendor_page"
            draft={draft}
            editing={editing}
            selection={null}
            onSelectionChange={() => {}}
            onPatch={vi.fn() as any}
            locale="en-US"
          />
        </SchemaRendererProvider>
        <Address />
      </MemoryRouter>
    </I18nProvider>,
  );
}

const expectNothingWritten = () => {
  for (const name of WRITES) expect(current.adapter[name], name).not.toHaveBeenCalled();
  expect(fetched.filter((call) => !call.startsWith('GET '))).toEqual([]);
};

const receiptReads = () => current.adapter.find.mock.calls.filter(([object]: [string]) => object === 'receipt');

describe.each(FACES)('a related list on a record page, on %s', (_face, editing) => {
  it('draws the sample record\'s related records, read as the record page reads them', async () => {
    renderPage(page([RELATED]), editing);
    expect(await screen.findByText('RC-1001')).toBeInTheDocument();
    expect(screen.getByText('RC-1002')).toBeInTheDocument();

    expect(receiptReads().length).toBeGreaterThan(0);
    for (const [, params] of receiptReads()) {
      expect(JSON.stringify(params.$filter)).toContain('"vendor"');
      expect(JSON.stringify(params.$filter)).toContain('"v1"');
    }
    // Not the raw address the list falls back to with no data source.
    expect(fetched.some((call) => /\/receipt\b/.test(call))).toBe(false);
  });

  it('reads nothing related while the object has no record', async () => {
    samples = [];
    renderPage(page([RELATED]), editing);
    await waitFor(() => expect(fetched.some((call) => call.includes('/api/v1/data/vendor'))).toBe(true));
    expect(await screen.findByText('Receipts')).toBeInTheDocument();
    expect(receiptReads()).toEqual([]);
    expect(screen.queryByText('RC-1001')).toBeNull();
  });

  it('offers no Add and no row delete, with an `add` on the list', async () => {
    renderPage(page([withAdd(RELATED.properties)]), editing);
    const cell = await screen.findByText('RC-1001');
    // The object's definition is what opens the row delete: it has answered.
    await waitFor(() => expect(current.adapter.getObjectSchema).toHaveBeenCalledWith('receipt'));
    const row = cell.closest('tr') ?? cell.parentElement!;
    expect(within(row as HTMLElement).queryAllByRole('button')).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Add$/ })).toBeNull();
    expectNothingWritten();
  });

  it('offers neither on a list bound to a parent of its own, which reads the shell\'s data source', async () => {
    const bound = withAdd({ ...RELATED.properties, parentDataSource: { object: 'vendor' } });
    renderPage(page([bound], { type: 'app', object: undefined }), editing);
    const cell = await screen.findByText('RC-1001');
    const row = cell.closest('tr') ?? cell.parentElement!;
    expect(within(row as HTMLElement).queryAllByRole('button')).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Add$/ })).toBeNull();
  });

  it('lists the attachments and offers no upload, rename or delete', async () => {
    renderPage(page([{ type: 'record:attachments' }]), editing);
    expect(await screen.findByText('invoice.pdf')).toBeInTheDocument();
    const panel = screen.getByTestId('record-attachments-panel');
    expect(panel).not.toHaveAttribute('data-attachments-drop');
    expect(panel.querySelector('input[type="file"]')).toBeNull();
    expect(within(panel).queryByRole('button', { name: /upload|rename|delete/i })).toBeNull();
    fireEvent.drop(panel, { dataTransfer: { files: [new File(['x'], 'x.txt')], types: ['Files'] } });
    expectNothingWritten();
  });

  it('with no attachment, says how many there are and asks for no upload', async () => {
    attachments = [];
    renderPage(page([{ type: 'record:attachments' }]), editing);
    const empty = await waitFor(() => {
      const line = document.querySelector('[data-attachments-empty]');
      expect(line).not.toBeNull();
      return line;
    });
    expect(empty).toHaveTextContent(/^0 attachments$/);
  });
});

/**
 * Every block that reads the record context's data source, on one page, over a
 * record that gives each its write: an approval to recall, a stage to move to,
 * fields to edit, lines to save, a comment box, rows to remove.
 */
const EVERY_RECORD_BLOCK = [
  { type: 'record:highlights', properties: { fields: ['name', 'stage'] } },
  { type: 'record:path', properties: { statusField: 'stage', allowStageChange: true } },
  { type: 'record:details', properties: { sections: [{ label: 'Facts', fields: ['name', 'stage'] }] } },
  { type: 'record:line_items', childObject: 'receipt', relationshipField: 'vendor', columns: [{ name: 'number' }] },
  { type: 'record:reference_rail', properties: { entries: [{ objectName: 'receipt', relationshipField: 'vendor' }] } },
  { type: 'record:activity', properties: {} },
  { type: 'record:chatter', properties: {} },
  { type: 'record:history', properties: {} },
  { type: 'record:attachments' },
  {
    type: 'page:tabs',
    properties: { items: [{ label: 'Receipts', children: [withAdd(RELATED.properties)] }] },
  },
];

describe('every record block on one page, in Preview', () => {
  it('writes nothing and stays on the page when every control on it is pressed', async () => {
    const vendor = {
      ...VENDOR,
      fields: {
        ...VENDOR.fields,
        approval_status: { type: 'text', label: 'Approval' },
        stage: {
          type: 'select',
          label: 'Stage',
          options: [{ value: 'new', label: 'New' }, { value: 'active', label: 'Active' }],
        },
      },
    };
    vi.stubGlobal('IntersectionObserver', InViewObserver);
    samples = [{ ...SAMPLE, stage: 'new', approval_status: 'pending' }];
    vendorDef = vendor;
    renderPage(page(EVERY_RECORD_BLOCK), false);
    // Once in the related list, once in the reference rail.
    await waitFor(() => expect(screen.getAllByText('RC-1001')).toHaveLength(2));
    // The line-item table's rows are inputs.
    expect(await screen.findByDisplayValue('RC-1002')).toBeInTheDocument();
    expect(await screen.findByText('invoice.pdf')).toBeInTheDocument();

    // The rows are the sample's own, written for the record page: none is a way
    // out of the editor.
    expect(screen.queryAllByRole('link', { hidden: true })).toEqual([]);
    for (const row of screen.getAllByText('RC-1001')) fireEvent.click(row);

    for (const text of screen.getAllByText('New')) fireEvent.doubleClick(text);
    // Three rounds: a press may draw the control the write hangs on.
    const pressed = new Set<Element>();
    for (let round = 0; round < 3; round += 1) {
      for (const control of screen.queryAllByRole('button', { hidden: true })) {
        pressed.add(control);
        await React.act(async () => { fireEvent.click(control); });
      }
      for (const box of screen.queryAllByRole('textbox', { hidden: true })) {
        await React.act(async () => { fireEvent.change(box, { target: { value: 'typed' } }); });
      }
    }
    expect(pressed.size).toBeGreaterThan(0);
    expectNothingWritten();
    expect(screen.getByTestId('address')).toHaveTextContent(/^\/$/);
  });
});

describe('a form on a page, in Preview', () => {
  it('sends nothing on submit and says why', async () => {
    const form = {
      type: 'object-form',
      properties: { objectName: 'receipt', mode: 'create', fields: ['number'], submitText: 'Save receipt' },
    };
    renderPage(page([form]), false);
    fireEvent.change(await screen.findByLabelText(/Number/), { target: { value: 'RC-9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save receipt' }));
    expect(await screen.findByText(/Nothing is saved from here/)).toBeInTheDocument();
    expectNothingWritten();
  });
});

describe('readOnlyCanvasSource', () => {
  // The writes above come from the table, so a write filed there as a read would
  // drop out of every case. What a member does is in its first word: a read
  // starts with one of these, and a word that is not here has to be a write.
  const READING_WORDS =
    /^(find|search|aggregate|query|get|peek|list|prefetch|held|on|export|download)(?=[A-Z]|$)/;

  it.each(Object.entries(CONTRACT_MEMBERS))('files %s as a %s, as its name says', (name, kind) => {
    expect(READING_WORDS.test(name) ? 'read' : 'write').toBe(kind);
  });

  it('lists no write among the reads the contract does not name', () => {
    expect([...ADAPTER_READS].filter((name) => !READING_WORDS.test(name))).toEqual([]);
  });

  it('refuses the writes the contract requires, with the sentence people read', async () => {
    const adapter = makeAdapter();
    const source = readOnlyCanvasSource(adapter, 'Nothing is saved.');
    for (const write of [
      () => source.create('receipt', {}),
      () => source.update('receipt', 'r1', {}),
      () => source.delete('receipt', 'r1'),
    ]) {
      const refusal = await write().then(() => null, (err: unknown) => err);
      expect(refusal).toBeInstanceOf(CanvasWriteRefusedError);
      expect((refusal as CanvasWriteRefusedError).userMessage).toBe('Nothing is saved.');
    }
    for (const name of WRITES) expect(adapter[name], name).not.toHaveBeenCalled();
  });

  it('has none of the optional writes, nor a member it does not know, and hands out no client that writes', async () => {
    const update = vi.fn();
    const adapter = { ...makeAdapter(), brandNewDoor: vi.fn(), getClient: () => ({ data: { update } }) };
    const source = readOnlyCanvasSource(adapter, 'Nothing is saved.') as any;
    for (const name of WRITES.filter((n) => !['create', 'update', 'delete'].includes(n))) {
      expect(source[name], name).toBeUndefined();
    }
    await expect(source.getClient().data.update('receipt', 'r1', {})).rejects.toBeInstanceOf(CanvasWriteRefusedError);
    expect(update).not.toHaveBeenCalled();
    expect(source.brandNewDoor).toBeUndefined();
  });

  it('reads through the source it wraps, as one object with stable members', async () => {
    const adapter = makeAdapter();
    const source = readOnlyCanvasSource(adapter, 'Nothing is saved.');
    await expect(source.find('receipt', { $top: 2 })).resolves.toEqual({ data: RECEIPTS, total: 2 });
    expect(adapter.find).toHaveBeenCalledWith('receipt', { $top: 2 });
    expect(adapter.find.mock.contexts[0]).toBe(adapter);
    expect(readOnlyCanvasSource(adapter, 'Nothing is saved.')).toBe(source);
    expect(source.find).toBe(source.find);
  });
});
