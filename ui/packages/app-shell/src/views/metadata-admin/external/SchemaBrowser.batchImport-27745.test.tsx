// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#27745 — the Studio flow over an OData datasource's entity sets:
 * the tables tab lists them, "Import selected" imports several at once with
 * lookup targets saved first, and an imported object stays read-only unless
 * the author opts in (offered only when the datasource allows writes).
 *
 * The REST client is the REAL module (`./api`); `fetch` is answered here by a
 * mocked federation service that behaves as the server does on the points the
 * flow depends on: a draft names a navigation whose target is not imported as
 * a review entry with `remoteType` `navigation → <entity set>`, and the same
 * draft taken after the target's save carries the lookup instead.
 *
 * objectstack#42791: both the dialog and "Import selected" save through the
 * server's import door. The mocked `/meta/object` door refuses a save naming no
 * package, as the server's does, so an import that goes back to it fails here.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, act, fireEvent, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

const tenancy = vi.hoisted(() => ({ posture: undefined as string | undefined }));
vi.mock('../../../hooks/useTenancyPosture.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTenancyPosture: () => tenancy.posture,
}));

import { SchemaBrowser } from './SchemaBrowser';
import { importRemoteTables } from './api';

const ENTITY_SETS = [
  { name: 'Categories', columnCount: 4 },
  { name: 'Products', columnCount: 6 },
  { name: 'Order_Details', columnCount: 5 },
];

/** Which entity set references which, as the Northwind `$metadata` declares it. */
const NAVIGATIONS: Record<string, Array<{ nav: string; target: string; column: string }>> = {
  Products: [{ nav: 'Category', target: 'Categories', column: 'category_id' }],
  Order_Details: [{ nav: 'Product', target: 'Products', column: 'product_id' }],
  Categories: [],
};

/** The name a draft suggests: the datasource's own package prefix. */
const draftName = (entitySet: string) => `erp_${entitySet.toLowerCase()}`;
/** The name an import saves under: the datasource's package is read-only, so its customization package's prefix. */
const objectName = (entitySet: string) => `erp_custom_${entitySet.toLowerCase()}`;

/** The object definition an import saved. */
interface SavedBody {
  fields: Record<string, unknown>;
  external: { remoteName?: string; writable?: boolean };
  /** The scope the import stated, as sent (objectstack#44402). */
  organizationScope?: unknown;
}

interface Service {
  saved: Array<{ name: string; body: SavedBody }>;
  drafts: string[];
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status < 400,
    status,
    statusText: 'STATUS',
    headers: new Headers(),
    json: async () => body,
  } as unknown as Response;
}

function mockService(opts: { refuse?: string; organizationColumns?: Record<string, string> } = {}): Service {
  const service: Service = { saved: [], drafts: [] };
  const imported = () => new Set(service.saved.map((s) => s.name));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.endsWith('/api/v1/datasources/erp/external/tables')) {
        const tables = ENTITY_SETS.map((t) => ({ ...t, organizationColumn: opts.organizationColumns?.[t.name] }));
        return jsonResponse({ success: true, data: { tables } });
      }
      const door = /\/api\/v1\/datasources\/erp\/external\/tables\/([^/]+)\/(draft|import)$/.exec(url);
      if (method === 'POST' && door) {
        const set = decodeURIComponent(door[1]!);
        const importing = door[2] === 'import';
        const name = importing ? objectName(set) : draftName(set);
        const fields: Record<string, unknown> = { id: { type: 'number' } };
        const review: Array<{ column: string; remoteType: string; note: string }> = [];
        for (const n of NAVIGATIONS[set] ?? []) {
          if (imported().has(objectName(n.target))) {
            fields[n.column] = { type: 'lookup', reference: objectName(n.target) };
          } else {
            fields[n.column] = { type: 'number' };
            review.push({ column: n.nav, remoteType: `navigation → ${n.target}`, note: 'navigation left out of the draft' });
          }
        }
        if (!importing) {
          service.drafts.push(set);
          return jsonResponse({
            success: true,
            data: {
              draft: {
                name,
                datasource: 'erp',
                definition: { name, datasource: 'erp', external: { remoteName: set }, fields },
                source: `export const ${set} = ObjectSchema.create({ name: '${name}' });`,
                review,
              },
            },
          });
        }
        if (set === opts.refuse) {
          return jsonResponse({ success: false, error: { code: 'PERMISSION_DENIED', message: 'manage_metadata is required' } }, 403);
        }
        const { writable, organizationScope } = JSON.parse(String(init?.body)) as {
          writable?: boolean;
          organizationScope?: unknown;
        };
        const body: SavedBody = {
          fields,
          external: { remoteName: set, ...(writable ? { writable: true } : {}) },
          ...(organizationScope !== undefined ? { organizationScope } : {}),
        };
        service.saved.push({ name, body });
        return jsonResponse({ success: true, data: { object: { name, definition: { name, ...body }, review } } }, 201);
      }
      if (method === 'PUT' && url.includes('/api/v1/meta/object/')) {
        return jsonResponse(
          {
            success: false,
            error: { code: 'WRITABLE_PACKAGE_REQUIRED', message: 'Name a writable package.', details: { writablePackages: [] } },
          },
          422,
        );
      }
      throw new Error(`mock federation service: no route for ${method} ${url}`);
    }),
  );
  return service;
}

afterEach(() => {
  tenancy.posture = undefined;
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

function mount(allowWrites?: boolean) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <SchemaBrowser datasource="erp" allowWrites={allowWrites} />
    </I18nProvider>,
  );
}

const checkbox = (label: string) => screen.getByRole('checkbox', { name: label });

describe('importRemoteTables — targets are saved before the tables that reference them', () => {
  it('saves Categories, then Products, then Order_Details, whatever order they were picked in', async () => {
    const service = mockService();
    const results = await importRemoteTables('erp', [ENTITY_SETS[2]!, ENTITY_SETS[1]!, ENTITY_SETS[0]!]);

    expect(service.saved.map((s) => s.name)).toEqual(['erp_custom_categories', 'erp_custom_products', 'erp_custom_order_details']);
    expect(service.saved[1]!.body.fields.category_id).toEqual({ type: 'lookup', reference: 'erp_custom_categories' });
    expect(service.saved[2]!.body.fields.product_id).toEqual({ type: 'lookup', reference: 'erp_custom_products' });
    expect(results.map((r) => [r.table.name, r.name, r.error])).toEqual([
      ['Categories', 'erp_custom_categories', undefined],
      ['Products', 'erp_custom_products', undefined],
      ['Order_Details', 'erp_custom_order_details', undefined],
    ]);
  });

  it('does not wait on a target outside the selection: the navigation stays left out and named', async () => {
    const service = mockService();
    const [result] = await importRemoteTables('erp', [ENTITY_SETS[1]!]);
    expect(service.saved.map((s) => s.name)).toEqual(['erp_custom_products']);
    expect(result!.review).toEqual([
      { column: 'Category', remoteType: 'navigation → Categories', note: 'navigation left out of the draft' },
    ]);
  });

  it('reports a refused import by its own words and goes on with the rest', async () => {
    const service = mockService({ refuse: 'Categories' });
    const results = await importRemoteTables('erp', [ENTITY_SETS[0]!, ENTITY_SETS[1]!]);
    expect(results.find((r) => r.table.name === 'Categories')?.error).toBe('manage_metadata is required (PERMISSION_DENIED)');
    // The target never landed, so its referrer is saved without the lookup.
    expect(service.saved.map((s) => s.name)).toEqual(['erp_custom_products']);
    expect(service.saved[0]!.body.fields.category_id).toEqual({ type: 'number' });
  });

  it('saves objects read-only unless writes are opted into', async () => {
    const service = mockService();
    await importRemoteTables('erp', [ENTITY_SETS[0]!]);
    await importRemoteTables('erp', [ENTITY_SETS[1]!], { writable: true });
    expect(service.saved[0]!.body.external).toEqual({ remoteName: 'Categories' });
    expect(service.saved[1]!.body.external).toEqual({ remoteName: 'Products', writable: true });
  });
});

describe('SchemaBrowser — the datasource page lists the entity sets and imports the selected ones', () => {
  it('lists every entity set with a checkbox and imports the picked ones in dependency order', async () => {
    const service = mockService();
    mount(false);
    await flush();

    for (const set of ENTITY_SETS) expect(screen.getByText(set.name)).toBeTruthy();
    // No write opt-in on a datasource that does not allow writes.
    expect(screen.queryByText('Allow writes to this object (read-only otherwise)')).toBeNull();

    fireEvent.click(checkbox('Select Products'));
    fireEvent.click(checkbox('Select Categories'));
    fireEvent.click(screen.getByRole('button', { name: 'Import selected (2)' }));
    await flush();

    expect(service.saved.map((s) => s.name)).toEqual(['erp_custom_categories', 'erp_custom_products']);
    expect(service.saved.every((s) => s.body.external.writable === undefined)).toBe(true);
    const summary = screen.getByTestId('schema-browser-batch-results');
    expect(summary.textContent).toContain('Imported 2 of 2 tables as objects.');
    expect(summary.textContent).toContain('Products→erp_custom_products');
  });

  it('select-all picks every listed entity set', async () => {
    const service = mockService();
    mount(false);
    await flush();
    fireEvent.click(checkbox('Select all tables'));
    fireEvent.click(screen.getByRole('button', { name: 'Import selected (3)' }));
    await flush();
    expect(service.saved.map((s) => s.name)).toEqual(['erp_custom_categories', 'erp_custom_products', 'erp_custom_order_details']);
  });

  // objectstack#43171 — a table wider than its card scrolls inside it. Clipped,
  // the last column went with it: Import could not be reached on a phone.
  it('lets a table wider than its card scroll sideways, so Import is never cut off', async () => {
    mockService();
    mount(false);
    const [importButton] = await screen.findAllByRole('button', { name: 'Import' });
    const table = screen.getByRole('table');
    expect(table).toContainElement(importButton!);
    expect(table.parentElement).toHaveClass('overflow-x-auto', 'rounded', 'border');
    expect(table.parentElement).not.toHaveClass('overflow-hidden');
  });

  it('offers the write opt-in when the datasource allows writes, off until ticked', async () => {
    const service = mockService();
    mount(true);
    await flush();

    fireEvent.click(checkbox('Select Categories'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Allow writes to this object (read-only otherwise)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import selected (1)' }));
    await flush();
    expect(service.saved[0]!.body.external).toEqual({ remoteName: 'Categories', writable: true });

    fireEvent.click(checkbox('Select Products'));
    // The opt-in stays as the author left it; untick it for a read-only import.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Allow writes to this object (read-only otherwise)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import selected (1)' }));
    await flush();
    expect(service.saved[1]!.body.external).toEqual({ remoteName: 'Products' });
  });
});

describe('ImportObjectDialog — one table, through the server\'s import door (objectstack#42791)', () => {
  const dialogImport = () => screen.getByRole('button', { name: 'Import as Object' });

  async function openDialog(set: string) {
    fireEvent.click(screen.getAllByRole('button', { name: 'Import' })[ENTITY_SETS.findIndex((t) => t.name === set)]!);
    await flush();
  }

  it('saves the object and names it as the server did, not as the draft suggested', async () => {
    const service = mockService();
    mount(false);
    await flush();
    await openDialog('Categories');

    expect(screen.getByText('erp_categories')).toBeTruthy();
    fireEvent.click(dialogImport());
    await flush();

    expect(service.saved.map((s) => [s.name, s.body.external])).toEqual([
      ['erp_custom_categories', { remoteName: 'Categories' }],
    ]);
    expect(screen.getByRole('dialog').textContent).toContain('Imported object erp_custom_categories.');
  });

  it('carries the write opt-in when it is ticked', async () => {
    const service = mockService();
    mount(true);
    await flush();
    await openDialog('Categories');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Allow writes to this object (read-only otherwise)' }));
    fireEvent.click(dialogImport());
    await flush();
    expect(service.saved[0]!.body.external).toEqual({ remoteName: 'Categories', writable: true });
  });

  it('keeps the draft on screen with the refusal, so the import can be sent again', async () => {
    const service = mockService({ refuse: 'Categories' });
    mount(false);
    await flush();
    await openDialog('Categories');
    fireEvent.click(dialogImport());
    await flush();
    expect(service.saved).toEqual([]);
    expect(screen.getByRole('dialog').textContent).toContain('manage_metadata is required (PERMISSION_DENIED)');
    expect(screen.getByText('erp_categories')).toBeTruthy();
    expect(dialogImport().hasAttribute('disabled')).toBe(false);
  });
});

describe('whose rows the tables hold, where organizations are kept apart (objectstack#44402)', () => {
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

  it('"Import selected" waits for the answer, sends it with every table, and asks again for the next ones', async () => {
    tenancy.posture = 'isolated';
    const service = mockService();
    mount(false);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Products' }));
    fireEvent.click(checkbox('Select Categories'));
    expect(button('Import selected (2)').disabled).toBe(true);

    fireEvent.click(screen.getByRole('radio', { name: /^Shared/ }));
    fireEvent.click(button('Import selected (2)'));
    await screen.findByTestId('schema-browser-batch-results');
    expect(service.saved.map((s) => [s.name, s.body.organizationScope])).toEqual([
      ['erp_custom_categories', 'shared'],
      ['erp_custom_products', 'shared'],
    ]);

    fireEvent.click(checkbox('Select Order_Details'));
    expect(button('Import selected (1)').disabled).toBe(true);
  });

  it('"Shared" names the ticked tables that have their own organization column before anything is sent', async () => {
    tenancy.posture = 'isolated';
    const service = mockService({ organizationColumns: { Products: 'OrganizationId', Order_Details: 'OrganizationId' } });
    mount(false);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Products' }));
    fireEvent.click(checkbox('Select Categories'));
    fireEvent.click(screen.getByRole('radio', { name: /^Shared/ }));
    expect(screen.getByText(/own organization column/).textContent).toContain(': Products (OrganizationId).');
    expect(service.saved).toEqual([]);
  });

  it('the import dialog offers the draft\'s remote columns and sends the one picked', async () => {
    tenancy.posture = 'isolated';
    const service = mockService();
    mount(false);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Import' }))[1]!);
    fireEvent.click(await screen.findByRole('radio', { name: /^Separate/ }));
    expect(button('Import as Object').disabled).toBe(true);

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['id', 'category_id']);
    fireEvent.keyDown(options[1]!, { key: 'Enter' });
    fireEvent.click(button('Import as Object'));
    await waitFor(() => expect(service.saved.map((s) => s.body.organizationScope)).toEqual([{ column: 'category_id' }]));
  });
});
