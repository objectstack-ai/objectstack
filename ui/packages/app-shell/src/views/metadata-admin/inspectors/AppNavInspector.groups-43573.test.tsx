// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43573 — menu groups in the app's nav-item inspector.
 *
 *  - switching the type to Group writes the `children` list the spec requires,
 *    and the buffer judges clean at once;
 *  - the Group field moves an entry into a group and out again, and the
 *    selection follows it;
 *  - leaving Group keeps the items it held, just after the entry.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
import { validateMetadataDraft } from '../clientValidation';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

const client = vi.hoisted(() => ({ list: async () => [] }));
vi.mock('../useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));

import { AppNavInspector } from './AppNavInspector';

afterEach(cleanup);

const METADATA = {
  apps: [],
  objects: [],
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

type Item = Record<string, unknown>;
let current: { navigation: Item[] } & Item;
let selected: string;

/** The inspector over a draft it edits, as its editor holds it. */
function Editor({ navigation, at }: { navigation: Item[]; at: string }) {
  const [draft, setDraft] = React.useState<Item>({ name: 'crm', label: 'CRM', navigation });
  const [selection, setSelection] = React.useState({ kind: 'nav', id: at });
  React.useLayoutEffect(() => {
    current = draft as typeof current;
    selected = selection.id;
  });
  return (
    <MetadataCtx.Provider value={METADATA as never}>
      <AppNavInspector
        type="app"
        name="crm"
        selection={selection}
        draft={draft}
        onPatch={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        onClearSelection={() => {}}
        onSelectionChange={(next) => next && setSelection(next)}
        locale="en-US"
        readOnly={false}
      />
    </MetadataCtx.Provider>
  );
}

async function pick(label: string, option: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

const url = (id: string, more: Item = {}): Item => ({ id, type: 'url', label: id, url: `https://example.com/${id}`, ...more });
const group = (id: string, children: Item[], more: Item = {}): Item => ({ id, type: 'group', label: id, children, ...more });
const issues = async () => (await validateMetadataDraft('app', current, undefined, { mode: 'edit' })).issues;

describe('objectstack#43573 — AppNavInspector menu groups', () => {
  it('switching to Group writes an empty `children` list, and the buffer judges clean', async () => {
    render(<Editor navigation={[{ id: 'team', type: 'object' }]} at="navigation[0]" />);
    // An app without a group has nowhere to move an entry to.
    expect(screen.queryByRole('combobox', { name: 'Group' })).toBeNull();
    await pick('Type', 'Group');
    expect(current.navigation).toEqual([{ id: 'team', type: 'group', children: [] }]);
    expect(await issues()).toEqual([]);
  });

  it('the Group field moves an entry into a later group and out again, the selection following it', async () => {
    render(<Editor navigation={[url('aa'), group('gg', [url('bb')]), url('cc')]} at="navigation[0]" />);
    await pick('Group', 'gg');
    expect(current.navigation).toEqual([group('gg', [url('bb'), url('aa')]), url('cc')]);
    expect(selected).toBe('navigation[0].children[1]');
    expect(await issues()).toEqual([]);
    await pick('Group', 'None');
    expect(current.navigation).toEqual([group('gg', [url('bb')]), url('cc'), url('aa')]);
    expect(selected).toBe('navigation[2]');
  });

  it('a moved entry is listed last where `order` weighs its new level, and a group is not offered itself', async () => {
    const { unmount } = render(<Editor navigation={[group('gg', [url('bb', { order: 5 })]), url('aa', { order: 1 })]} at="navigation[1]" />);
    await pick('Group', 'gg');
    expect(current.navigation).toEqual([group('gg', [url('bb', { order: 5 }), url('aa', { order: 5 })])]);
    unmount();
    render(<Editor navigation={[group('gg', [group('inner', [])]), group('hh', [])]} at="navigation[0]" />);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Group' }), { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'hh']));
  });

  it('leaving Group moves the items it held to just after it, in the order the menu listed them', async () => {
    const held = [url('bb', { order: 2 }), url('aa', { order: 1 })];
    render(<Editor navigation={[group('gg', held, { order: 3 }), url('zz', { order: 3 })]} at="navigation[0]" />);
    await pick('Type', 'Link (URL)');
    expect(current.navigation).toEqual([
      { id: 'gg', type: 'url', label: 'gg', order: 3 },
      url('aa', { order: 3 }),
      url('bb', { order: 3 }),
      url('zz', { order: 3 }),
    ]);
  });
});
