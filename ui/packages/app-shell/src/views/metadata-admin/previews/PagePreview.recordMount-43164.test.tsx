// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A record page's preview keeps its editing surface mounted when the sample
 * records arrive.
 *
 * The samples answer after the first paint. The preview used to draw the canvas
 * bare before them and inside the record context after them, so React mounted
 * the canvas again and an open "Add block" picker closed by itself.
 *
 * The canvas, the record context and `record:details` are real; only the two
 * endpoints `PagePreview` reads are answered by a double, and the sample
 * request is held until the test releases it.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
// Registers `record:details`, which the canvas resolves through the registry.
import '@object-ui/plugin-detail';

/** Stable stub identity: `PagePreview` carries `perms` in an effect dep list. */
const { permsStub } = vi.hoisted(() => ({
  permsStub: {
    isLoaded: true,
    checkField: () => true,
    check: () => ({ allowed: true }),
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    userId: null,
    systemPermissions: undefined,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  },
}));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => permsStub as any };
});

// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { PagePreview } from './PagePreview';

const OBJECT = 'showcase_account';
const OBJECT_DEF = {
  name: OBJECT,
  label: 'Account',
  fields: {
    name: { type: 'text', label: 'Account Name' },
    account_code: { type: 'text', label: 'Account Code' },
  },
};
const RECORD = { id: 'acc_1', name: 'Northwind', account_code: 'NW-001' };
const DRAFT = {
  name: 'account_page',
  label: 'Account page',
  type: 'record',
  object: OBJECT,
  kind: 'full',
  regions: [
    {
      name: 'main',
      components: [
        { type: 'record:details', properties: { sections: [{ label: 'Facts', fields: ['account_code'] }] } },
      ],
    },
  ],
};

const PLACEHOLDER = '[data-record-details-placeholder]';
const BOUND_DETAILS = '[data-obj-type="record:details"]:not([data-record-details-placeholder])';

/** Answer the object's schema at once and hold the sample request. */
function holdSamples() {
  let answer!: (records: unknown[]) => void;
  const samples = new Promise<unknown[]>((resolve) => { answer = resolve; });
  const asked = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const reply = (body: unknown) => ({ headers: new Headers(), ok: true, json: async () => body }) as any;
    if (url.startsWith('/api/v1/meta/object/')) return reply({ item: OBJECT_DEF });
    if (url.startsWith(`/api/v1/data/${OBJECT}`)) {
      asked();
      return reply({ records: await samples });
    }
    // The record-edit probe and anything else the real blocks ask for.
    return reply({});
  }));
  return { asked, release: (records: unknown[]) => act(async () => { answer(records); }) };
}

function renderPreview(editing: boolean) {
  return render(
    <PagePreview
      type="page"
      name={DRAFT.name}
      draft={DRAFT}
      editing={editing}
      selection={null}
      onSelectionChange={() => {}}
      onPatch={vi.fn() as any}
      locale="en-US"
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PagePreview keeps its editing surface mounted when the sample records arrive', () => {
  it('leaves an open "Add block" picker, and what was typed in it, as they were', async () => {
    const { asked, release } = holdSamples();
    renderPreview(true);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    // Before the samples there is no record context: the block says so.
    expect(document.querySelector(PLACEHOLDER)).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add block' }));
    const search = screen.getByPlaceholderText<HTMLInputElement>(/search/i);
    fireEvent.change(search, { target: { value: 'chart' } });

    await release([RECORD]);

    // The samples did arrive, and the block draws the record.
    await waitFor(() => expect(document.querySelector(BOUND_DETAILS)?.textContent).toContain('NW-001'));
    expect(search.isConnected).toBe(true);
    expect(search.value).toBe('chart');
  });

  it('draws the blocks without a record while the object has no rows', async () => {
    const { asked, release } = holdSamples();
    renderPreview(true);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await release([]);
    expect(document.querySelector(PLACEHOLDER)).not.toBeNull();
    expect(document.querySelector(BOUND_DETAILS)).toBeNull();
    // Nor is there a sample to pick.
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('keeps the read-only preview\'s scroll area, so its position is not lost', async () => {
    const { asked, release } = holdSamples();
    renderPreview(false);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    const scrollArea = document.querySelector(PLACEHOLDER)!.closest('.overflow-auto');
    expect(scrollArea).not.toBeNull();

    await release([RECORD]);

    await waitFor(() => expect(document.querySelector(BOUND_DETAILS)?.textContent).toContain('NW-001'));
    expect(scrollArea!.isConnected).toBe(true);
    expect(scrollArea!.contains(document.querySelector(BOUND_DETAILS))).toBe(true);
  });
});
