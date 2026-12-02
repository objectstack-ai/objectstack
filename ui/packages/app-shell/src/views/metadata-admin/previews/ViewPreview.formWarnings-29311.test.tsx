// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#29311, at the `@objectstack/spec` 19 answer (ADR-0159 D7) — the
 * Studio view canvas has no form warnings block.
 *
 * Until spec 19 a `view` item could be a form, the view read added the lint's
 * `form-field-unknown` finding to `_diagnostics.warnings` (objectstack#29196,
 * `{ path, message }`, the path item-relative: `config.sections.0.fields.1`),
 * and `ViewPreview`'s form route showed each at the section it points into.
 * A view is a list now: a form is a `form` item with its own editor, and no
 * `view` read serves a form row or a warning into a form section.
 *
 * The first `describe` keeps #29311's cases as what the canvas answers for a
 * draft that still names the retired family:
 *   - there is no `view-form-warnings` block, whatever is handed in;
 *   - a served warning is still said, in the one warn block the canvas has,
 *     with the server's message as served and its path as the server wrote it
 *     (no section is looked up);
 *   - no warnings (an empty list, or none passed) draws no block;
 *   - errors are not this block's: an error-only list draws none.
 *
 * objectstack#31938 — the list canvas (the last `describe`): since
 * objectstack#31866 the read adds `list-view-field-unknown` for a column naming
 * a field its object lacks (`config.columns.1.field`). The list canvas drew
 * none of it, and its own query was refused for that column. The block now
 * names each column, and a warning on a column holds the canvas, so the
 * refusal is not drawn a second time.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { SchemaRendererProvider } from '@object-ui/react';
// Module scope, not a hook: this import IS the `object-view` registration the
// list branch's canvas resolves (the last `describe`).
import '@object-ui/plugin-view';
import type { DataSource } from '@object-ui/types';
import { ViewPreview } from './ViewPreview';
import type { MetadataPreviewProps } from '../preview-registry';

afterEach(cleanup);

/** A stub adapter: the members the canvas calls, not the whole `DataSource` surface. */
function createDataSource(): DataSource {
  return {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: 'task', fields: { title: { name: 'title', type: 'text' } } })),
  } as unknown as DataSource;
}

/** The lint's wording, as the server served it on a form row (objectstack#29196). */
const MESSAGE =
  'task.form: field "no_such_field" is not a field on object "task" — it is silently skipped and never renders on the form';

/** A draft naming the retired form family: no `view` read serves one since spec 19. */
const formView = {
  name: 'task.form',
  object: 'task',
  viewKind: 'form',
  label: 'Task intake',
  config: {
    type: 'simple',
    sections: [
      { name: 'overview', label: 'Overview', fields: ['title', 'no_such_field'] },
      { name: 'details', fields: [{ field: 'no_such_field_2' }] },
    ],
  },
};

function renderForm(diagnostics: MetadataPreviewProps['diagnostics']) {
  render(
    <SchemaRendererProvider dataSource={createDataSource()} apiFetch={vi.fn(async () => new Response(null, { status: 501 }))}>
      <ViewPreview type="view" name="task.form" draft={formView} locale="en-US" diagnostics={diagnostics} />
    </SchemaRendererProvider>,
  );
}

/** The retired block's rows, and the rows of the one block the canvas has. */
const formItems = () => screen.queryAllByTestId('view-form-warning');
const items = () => screen.queryAllByTestId('view-list-warning');

describe('objectstack#29311 at spec 19 — the view canvas has no form warnings block', () => {
  it('a warning into a section draws no form block; it is said as served, at the path as written', () => {
    renderForm([{ path: 'config.sections.0.fields.1', message: MESSAGE, severity: 'warning' }]);
    expect(screen.queryByTestId('view-form-warnings')).toBeNull();
    expect(formItems()).toHaveLength(0);
    const block = screen.getByTestId('view-list-warnings');
    expect(block).toHaveTextContent('1 warning(s)');
    expect(items()).toHaveLength(1);
    // No section is looked up: the place is the server's path, not `Overview`.
    expect(items()[0].textContent).toBe(`config.sections.0.fields.1: ${MESSAGE}`);
    expect(items()[0].getAttribute('data-path')).toBe('config.sections.0.fields.1');
  });

  it('no section is named by its label or its name; every path is shown as written', () => {
    renderForm([
      { path: 'config.sections.1.fields.0', message: 'second', severity: 'warning' },
      { path: 'config.type', message: 'third', severity: 'warning' },
    ]);
    expect(screen.queryByTestId('view-form-warnings')).toBeNull();
    expect(items().map((li) => li.textContent)).toEqual(['config.sections.1.fields.0: second', 'config.type: third']);
  });

  it('no warnings, no block: an empty list and an absent one alike', () => {
    renderForm([]);
    expect(screen.queryByTestId('view-form-warnings')).toBeNull();
    expect(screen.queryByTestId('view-list-warnings')).toBeNull();
    cleanup();
    renderForm(undefined);
    expect(screen.queryByTestId('view-form-warnings')).toBeNull();
    expect(screen.queryByTestId('view-list-warnings')).toBeNull();
    // The canvas itself is up: its heading is drawn.
    expect(screen.getByRole('heading', { name: 'Task intake' })).toBeTruthy();
  });

  it('errors are not this block\'s: an error-only list draws none', () => {
    renderForm([{ path: 'config.sections.0', message: 'refused', severity: 'error' }]);
    expect(screen.queryByTestId('view-form-warnings')).toBeNull();
    expect(screen.queryByTestId('view-list-warnings')).toBeNull();
  });
});


// ---------------------------------------------------------------------------
// objectstack#31938 — the list canvas
// ---------------------------------------------------------------------------

/** The card's object: it declares `total_cost`; the shipped view names `cost_total`. */
const aiTraces = {
  name: 'ai_traces',
  label: 'AI Traces',
  fields: {
    model: { name: 'model', type: 'text', label: 'Model' },
    total_cost: { name: 'total_cost', type: 'number', label: 'Total Cost' },
  },
};

/** A server sentence, as served. The block shows it verbatim and nothing parses it. */
const COLUMN_MESSAGE = 'field "cost_total" does not exist on object "ai_traces". Did you mean "total_cost"?';

function createListDataSource() {
  return {
    find: vi.fn(async () => ({ data: [{ id: 'r1', model: 'm1', total_cost: 2 }], total: 1 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => aiTraces),
  };
}

/** The host's authenticated fetch; a 501 is the explain engine's "not implemented", read fail-open. */
const apiFetch = vi.fn(async () => new Response(null, { status: 501 }));

function renderList(columns: unknown[], diagnostics: MetadataPreviewProps['diagnostics']) {
  const dataSource = createListDataSource();
  render(
    <SchemaRendererProvider dataSource={dataSource as unknown as DataSource} apiFetch={apiFetch}>
      <ViewPreview
        type="view"
        name="ai_traces.all"
        draft={{ name: 'ai_traces.all', object: 'ai_traces', viewKind: 'list', config: { type: 'grid', columns } }}
        locale="en-US"
        diagnostics={diagnostics}
      />
    </SchemaRendererProvider>,
  );
  return dataSource;
}

const listItems = () => screen.queryAllByTestId('view-list-warning');

/** Let every effect a mounted canvas would run settle, so "never asked" is a reading. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('objectstack#31938 — the list view canvas shows its served column warnings and holds its refused query', () => {
  it('the cost_total reproduction: the column is named by its label, and the canvas is held', async () => {
    const dataSource = renderList(
      [{ field: 'model', label: 'Model' }, { field: 'cost_total', label: 'Cost' }],
      [{ path: 'config.columns.1.field', message: COLUMN_MESSAGE, severity: 'warning' }],
    );
    expect(screen.getByTestId('view-list-warnings')).toHaveTextContent('1 warning(s)');
    expect(listItems().map((li) => li.textContent)).toEqual([`Cost: ${COLUMN_MESSAGE}`]);
    expect(listItems()[0].getAttribute('data-path')).toBe('config.columns.1.field');
    expect(screen.getByTestId('view-list-preview-held')).toHaveTextContent('The list preview is held');
    await settle();
    // The canvas is not mounted: no query that the server would refuse is sent.
    expect(dataSource.find).not.toHaveBeenCalled();
    expect(dataSource.getObjectSchema).not.toHaveBeenCalled();
  });

  it('a bare-string column is named by its field, and holds the canvas too', async () => {
    const dataSource = renderList(
      ['model', 'cost_total'],
      [{ path: 'config.columns.1', message: COLUMN_MESSAGE, severity: 'warning' }],
    );
    expect(listItems().map((li) => li.textContent)).toEqual([`cost_total: ${COLUMN_MESSAGE}`]);
    expect(screen.getByTestId('view-list-preview-held')).toBeTruthy();
    await settle();
    expect(dataSource.find).not.toHaveBeenCalled();
  });

  it('a warning off the columns draws above a mounted canvas: a position nested in a column is not its field', async () => {
    const dataSource = renderList(
      ['model'],
      [
        { path: 'config.columns.0.summary.field', message: 'nested', severity: 'warning' },
        { path: 'config.rowColor.field', message: 'row colour', severity: 'warning' },
      ],
    );
    expect(listItems().map((li) => li.textContent)).toEqual([
      'config.columns.0.summary.field: nested',
      'config.rowColor.field: row colour',
    ]);
    expect(screen.queryByTestId('view-list-preview-held')).toBeNull();
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
  });

  it('CONTROL: no warning draws no block, and the canvas mounts and queries as before', async () => {
    const dataSource = renderList(['model', 'total_cost'], undefined);
    expect(screen.queryByTestId('view-list-warnings')).toBeNull();
    expect(screen.queryByTestId('view-list-preview-held')).toBeNull();
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
  });

  it('CONTROL: an error on a column is not this block\'s and holds nothing', async () => {
    const dataSource = renderList(
      ['model', 'cost_total'],
      [{ path: 'config.columns.1', message: 'refused', severity: 'error' }],
    );
    expect(screen.queryByTestId('view-list-warnings')).toBeNull();
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
  });
});
