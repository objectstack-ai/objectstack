// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43557: the address preview of a menu entry shows its template
 * variables as written. An `object` entry that reads its record from `{data}`
 * showed `#`, "no target yet", though it is right; `{current_user_id}` was
 * shown percent-encoded.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
// The source loads these through dynamic imports; load them here so the first
// load is paid during collection, never inside a case's timeout.
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

// ONE client for the whole file (see AppNavInspector.labelInherits-11196).
// The filters editor reads the object's fields through `withPreviewDrafts`.
const client = vi.hoisted(() => ({
  list: async () => [],
  get: async () => undefined,
  withPreviewDrafts() {
    return this;
  },
}));

vi.mock('../useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));

import { AppNavInspector } from './AppNavInspector';

afterEach(cleanup);

const METADATA = {
  apps: [],
  objects: [{ name: 'support_ticket', label: 'Ticket' }],
  dashboards: [],
  reports: [],
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
  getTypeStatus: () => 'ready' as const,
};

/** The address the preview shows for `item`. It is drawn by the first render, from the draft alone. */
function preview(item: Record<string, unknown>): string | null {
  render(
    <MetadataCtx.Provider value={METADATA as never}>
      <AppNavInspector
        type="app"
        name="helpdesk"
        selection={{ kind: 'nav', id: 'navigation[0]' }}
        draft={{ name: 'helpdesk', label: 'Helpdesk', navigation: [item] }}
        onPatch={() => {}}
        onClearSelection={() => {}}
        locale="en-US"
        readOnly={false}
      />
    </MetadataCtx.Provider>,
  );
  return screen.getByTestId('nav-target-preview').lastElementChild?.textContent ?? null;
}

const TICKET = { id: 'nav_ticket', type: 'object', label: 'Ticket', objectName: 'support_ticket' };
const OWN_READ = { dataSource: { provider: 'api', read: { url: '/api/v1/tickets/latest' } } };

describe('objectstack#43557: the address preview keeps template variables as written', () => {
  it.each([
    ['`{data}`, read from the entry\'s own data source', { ...TICKET, ...OWN_READ, recordId: '{data}' }, '/record/{data}'],
    ['`{data}`, opened in edit mode', { ...TICKET, ...OWN_READ, recordId: '{data}', recordMode: 'edit' }, '/record/{data}/edit'],
    ['`{current_user_id}`', { ...TICKET, recordId: '{current_user_id}' }, '/record/{current_user_id}'],
    ['a variable in a filter', { ...TICKET, filters: { org: '{current_org_id}' } }, '/data?filter%5Borg%5D={current_org_id}'],
  ])('shows %s', (_name, item, address) => {
    expect(preview(item)).toBe(`/apps/helpdesk/support_ticket${address}`);
  });

  it.each([
    ['a dashboard entry with no dashboard', { id: 'nav_board', type: 'dashboard', label: 'Board' }],
    ['a page entry with no page', { id: 'nav_page', type: 'page', label: 'Page' }],
    ['a url entry with no address', { id: 'nav_link', type: 'url', label: 'Link' }],
  ])('CONTROL: %s still reads `#`', (_name, item) => {
    expect(preview(item)).toBe('#');
  });

  it('CONTROL: `{data}` on an entry with no data source of its own opens the list, as the menu does', () => {
    expect(preview({ ...TICKET, recordId: '{data}' })).toBe('/apps/helpdesk/support_ticket');
  });

  it.each([
    ['a b', 'a%20b'],
    ['%7Bdata%7D', '%257Bdata%257D'],
    ['{Data}', '%7BData%7D'],
  ])('CONTROL: the record id %s, no variable, stays encoded', (recordId, encoded) => {
    expect(preview({ ...TICKET, recordId })).toBe(`/apps/helpdesk/support_ticket/record/${encoded}`);
  });

  it('CONTROL: a url entry\'s own encoded text is not altered', () => {
    const url = 'https://example.com/login?next=%7Bcurrent_user_id%7D&t=%7Bdata%7D';
    expect(preview({ id: 'nav_link', type: 'url', label: 'Link', url })).toBe(url);
  });
});
