// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page inspector hands its form the source object's catalogs.
 *
 * It mounted `SchemaForm` with no widget context, so on a List / Interface page
 * the columns, sort, user-filter and button editors read "no object bound" and
 * offered nothing, whatever `interfaceConfig.source` named.
 *
 * The transport is the REAL `MetadataClient` over a stub `fetch`, so the cases
 * read what the inspector asks the server and what the author is then offered.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MetadataClient } from '@object-ui/data-objectstack';

const h = vi.hoisted(() => ({ client: undefined as unknown }));

vi.mock('../useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => h.client,
}));

// The source under test reaches these through a dynamic `import()`: pay their
// load at collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { PageDefaultInspector } from './PageDefaultInspector';

const OBJECTS: Record<string, Record<string, unknown>> = {
  ticket: {
    name: 'ticket',
    label: 'Ticket',
    fields: {
      subject: { type: 'text', label: 'Subject' },
      priority: { type: 'select', label: 'Priority' },
      organization_id: { type: 'lookup', label: 'Organization', system: true, hidden: true },
    },
    actions: [{ name: 'escalate', label: 'Escalate' }],
  },
  invoice: {
    name: 'invoice',
    label: 'Invoice',
    fields: { amount: { type: 'currency', label: 'Amount' } },
    actions: [{ name: 'send_invoice', label: 'Send invoice' }],
  },
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith('/meta/object')) return json(200, Object.values(OBJECTS));
    const name = pathname.match(/\/meta\/object\/([^/]+)$/)?.[1];
    if (name && OBJECTS[name]) return json(200, { type: 'object', name, item: OBJECTS[name] });
    return json(404, { success: false, error: { code: 'not_found', message: 'Not found' } });
  }) as typeof fetch;
  h.client = new MetadataClient({ baseUrl: 'http://meta.test', fetch: fetchImpl });
});

afterEach(cleanup);

function Host({ interfaceConfig }: { interfaceConfig: Record<string, unknown> }) {
  const [draft, setDraft] = React.useState<Record<string, unknown>>({
    name: 'my_list',
    label: 'My list',
    type: 'list',
    interfaceConfig,
  });
  return (
    <PageDefaultInspector
      type="page"
      name="my_list"
      draft={draft}
      onPatch={(patch) => setDraft((d) => ({ ...d, ...patch }))}
      onSelectionChange={() => {}}
      readOnly={false}
      locale="en-US"
    />
  );
}

const columnsPicker = () => screen.getByRole('combobox', { name: 'Add field…' });
const columnsReady = () => waitFor(() => expect(columnsPicker()).toBeEnabled());

/** Open a picker and read what it offers, then close it. */
async function offeredBy(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement): Promise<string> {
  await user.click(trigger);
  const text = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '').join(' | ');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryAllByRole('option')).toHaveLength(0));
  return text;
}

describe('PageDefaultInspector — the source object feeds the list page editors', () => {
  it('offers the source object’s fields to columns, sort, filter, user filters, and its actions to buttons', async () => {
    const user = userEvent.setup();
    render(
      <Host
        interfaceConfig={{
          source: 'ticket',
          sort: [{ field: 'priority', order: 'asc' }],
          userFilters: { element: 'dropdown', fields: [] },
        }}
      />,
    );
    await columnsReady();

    const columns = await offeredBy(user, columnsPicker());
    expect(columns).toContain('Subject');
    expect(columns).toContain('Priority');
    // A column the platform injects and hides stays out, as in the generic editor.
    expect(columns).not.toContain('Organization');

    // The stored sort row draws its field as a picker over the object's fields.
    await user.click(screen.getByRole('button', { name: /#1 — priority/ }));
    expect(await offeredBy(user, await screen.findByRole('combobox', { name: 'Field' }))).toContain('Subject');

    // The base filter opens the condition builder, not the bind-an-object hint.
    await user.click(screen.getByTestId('filter-builder-trigger'));
    expect(await screen.findByRole('button', { name: /add filter/i })).toBeInTheDocument();
    expect(screen.queryByText(/bind a source object/i)).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    expect(await offeredBy(user, screen.getByTestId('filter-mode-add-field'))).toContain('Subject');
    expect(await offeredBy(user, screen.getByTestId('action-multi-add'))).toContain('Escalate');
  });

  it('writes a chosen column to the draft', async () => {
    const user = userEvent.setup();
    render(<Host interfaceConfig={{ source: 'ticket' }} />);
    await columnsReady();
    await user.click(columnsPicker());
    await user.click(await screen.findByRole('option', { name: /Subject/ }));
    expect(await screen.findByText('subject', { selector: 'code' })).toBeInTheDocument();
  });

  it('offers the other object’s fields and actions after the source object changes', async () => {
    const user = userEvent.setup();
    render(<Host interfaceConfig={{ source: 'ticket' }} />);
    await columnsReady();
    expect(await offeredBy(user, columnsPicker())).toContain('Subject');

    // The author's own edit: the Source picker lists the objects by label.
    const source = screen.getAllByRole('combobox').find((el) => el.textContent?.includes('Ticket'));
    expect(source).toBeDefined();
    await user.click(source!);
    await user.click(await screen.findByRole('option', { name: /Invoice/ }));

    await columnsReady();
    const columns = await offeredBy(user, columnsPicker());
    expect(columns).toContain('Amount');
    expect(columns).not.toContain('Subject');
    const actions = await offeredBy(user, screen.getByTestId('action-multi-add'));
    expect(actions).toContain('Send invoice');
    expect(actions).not.toContain('Escalate');
  });

  it('keeps the "bind an object first" hints while no source object is set', async () => {
    render(<Host interfaceConfig={{ userFilters: { element: 'dropdown', fields: [] } }} />);
    expect(columnsPicker()).toBeDisabled();
    expect(columnsPicker()).toHaveTextContent('No object bound');
    expect(screen.getByTestId('action-multi-add')).toBeDisabled();
    expect(screen.getByTestId('action-multi-add')).toHaveTextContent(/bind a source object/i);
    expect(screen.getByTestId('filter-mode-fields')).toHaveTextContent(/bind a source object/i);
  });

  it('says the catalog could not be loaded when the source names no object, for fields and actions alike', async () => {
    render(<Host interfaceConfig={{ source: 'gone' }} />);
    expect(await screen.findByTestId('field-multi-load-failed')).toBeInTheDocument();
    expect(screen.getByTestId('action-multi-load-failed')).toBeInTheDocument();
  });
});
