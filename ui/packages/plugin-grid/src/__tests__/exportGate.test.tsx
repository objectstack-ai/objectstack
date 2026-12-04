/**
 * Export permission gate — object-level `operations.export`.
 *
 * Covers the hard gate: when `operations.export === false` the export button
 * is hidden; default-allow keeps it visible when the key is omitted.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

registerAllFields();

const data = [
  { id: '1', name: 'Alice' },
  { id: '2', name: 'Bob' },
];

function renderGrid(opts?: Record<string, any>) {
  const schema: any = {
    type: 'object-grid',
    objectName: 'test_object',
    columns: [{ field: 'name', label: 'Name' }],
    data: { provider: 'value', items: data },
    exportOptions: { formats: ['csv', 'xlsx'] },
    ...opts,
  };
  return render(
    <ActionProvider>
      <ObjectGrid schema={schema} />
    </ActionProvider>
  );
}

describe('ObjectGrid export permission gate', () => {
  it('shows the export button by default (operations.export omitted)', () => {
    renderGrid();
    expect(screen.getByRole('button', { name: /export/i })).toBeInTheDocument();
  });

  it('hides the export button when operations.export is false', () => {
    renderGrid({ operations: { export: false } });
    expect(screen.queryAllByRole('button', { name: /export/i }).length).toBe(0);
  });

  it('keeps the export button when operations is set but export is omitted (default-allow)', () => {
    renderGrid({ operations: { create: false } });
    expect(screen.getByRole('button', { name: /export/i })).toBeInTheDocument();
  });
});

/**
 * Dead-format gate (objectui#2942): declared formats the runtime cannot
 * deliver must not render as menu items whose click silently does nothing.
 * xlsx needs the server stream, which inline (provider: 'value') data never
 * has; pdf is implemented nowhere.
 *
 * `'pdf'` is no longer AUTHORABLE (objectui#4535): it left the spec's format
 * enum in @objectstack/spec 17.0.0 (objectstack#8010, after PDF export itself
 * was declined as objectstack#1301 NOT_PLANNED), and the local type dropped it
 * with the spec. These two cases therefore no longer pin a supported
 * declaration — they pin the LEGACY one: metadata stored before the retirement
 * still carries `'pdf'` until `os migrate meta --from 16` rewrites it, and such
 * a value must keep reaching the user as "not in the menu" rather than as a
 * dead menu item. The schema here is `any`, which is what a stored document
 * arriving from the wire is, so the cases read the same after the retirement as
 * before it — the format filter that drops them is format-agnostic and has no
 * `'pdf'` branch to lose.
 */
describe('ObjectGrid export dead formats', () => {
  it('drops a legacy pdf and (with inline data) xlsx from the menu, keeping csv', async () => {
    renderGrid({ exportOptions: { formats: ['csv', 'xlsx', 'pdf'] } });

    fireEvent.click(screen.getByRole('button', { name: /export/i }));

    expect(await screen.findByRole('button', { name: /export as csv/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /export as pdf/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /export as xlsx/i })).toBeNull();
  });

  it('hides the export button entirely when no declared format is deliverable', () => {
    // A pre-17 document whose only format is the retired `'pdf'`: nothing is
    // deliverable, so the toolbar offers no export at all.
    renderGrid({ exportOptions: { formats: ['pdf'] } });
    expect(screen.queryAllByRole('button', { name: /export/i }).length).toBe(0);
  });
});

/**
 * objectstack#39475 — the grid half of the list ruling (option A): a grid over
 * an object that declares no `exportOptions` reads the absent block as the
 * default one, as `plugin-list`'s list view does — the default formats, `csv`
 * and `json`. The author-placed object table therefore offers Export unasked.
 * Who may export does not move: the server folds the caller's `allowExport`
 * grant into the object's effective `export` operation (`/me/permissions`
 * `apiOperations`), so a caller served no `export` sees no Export entry. A
 * platform screen that composes a grid turns it off with
 * `exportOptions: { formats: [] }` on the node it builds; a grid that names no
 * object stays explicit-only.
 */
describe('ObjectGrid.exportDefaultOn-39475', () => {
  const OBJECT = 'test_object';

  const session = (apiOperations: string[]): MePermissionsAuthenticatedResponse => ({
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    hasAnyQueue: false,
    objectsUsingQueues: [],
    positions: ['member'],
    permissionSets: ['member'],
    objects: { [OBJECT]: { allowRead: true, apiOperations } as never },
    fields: {},
  });

  /** An author-placed table: an object, inline rows, no `exportOptions`. */
  function renderTable(opts: { schema?: Record<string, any>; apiOperations?: string[] } = {}) {
    const schema: any = {
      type: 'object-grid',
      objectName: OBJECT,
      columns: [{ field: 'name', label: 'Name' }],
      data: { provider: 'value', items: data },
      ...opts.schema,
    };
    let tree = (
      <ActionProvider>
        <ObjectGrid schema={schema} />
      </ActionProvider>
    );
    if (opts.apiOperations) {
      tree = <MePermissionsProvider initialPermissions={session(opts.apiOperations)}>{tree}</MePermissionsProvider>;
    }
    return render(tree);
  }

  const exportButton = () => screen.queryByRole('button', { name: /^export$/i });

  it('THE CHANGE — an object table that declares no exportOptions draws Export and offers csv and json', async () => {
    renderTable();
    fireEvent.click(screen.getByRole('button', { name: /^export$/i }));
    expect(await screen.findByRole('button', { name: /export as csv/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /export as json/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /export as xlsx/i })).toBeNull();
  });

  it('THE CHANGE — a caller the server serves `export` (the `allowExport` grant) sees Export on the undeclared table', () => {
    renderTable({ apiOperations: ['get', 'list', 'aggregate', 'search', 'export'] });
    expect(exportButton()).toBeInTheDocument();
  });

  it('a caller the server serves no `export` (no `allowExport` grant) sees no Export on the undeclared table', () => {
    renderTable({ apiOperations: ['get', 'list', 'aggregate', 'search'] });
    expect(exportButton()).toBeNull();
  });

  it('a platform host that writes `exportOptions: { formats: [] }` shows no Export', () => {
    renderTable({ schema: { exportOptions: { formats: [] } } });
    expect(exportButton()).toBeNull();
  });

  it('a grid that names no object stays explicit-only: no block, no Export', () => {
    renderTable({ schema: { objectName: undefined } });
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(exportButton()).toBeNull();
  });

  it('CONTROL — the same object-less grid declaring the block draws Export', () => {
    renderTable({ schema: { objectName: undefined, exportOptions: { formats: ['csv'] } } });
    expect(exportButton()).toBeInTheDocument();
  });
});
