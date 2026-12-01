// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38834 — binding an Object in the app's nav-item inspector raises
 * no spec banner unless the body that would be saved fails the spec.
 *
 * The editor's live check judges the in-memory buffer, and a key that is
 * present with an `undefined` value is still a key to a strict schema, while
 * the save's JSON drops it. So a key the inspector clears is REMOVED from the
 * written item, never written as `undefined`.
 *
 *  - binding an Object writes no `object` key, and the buffer judges clean;
 *  - a legacy `object` key is removed by the bind (the migration still runs);
 *  - switching the type, and setting a URL, write no undefined-valued key;
 *  - CONTROL: a buffer carrying a real off-spec key is still refused.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MetadataCtx } from '@object-ui/react';
import { validateMetadataDraft } from '../clientValidation';
// clientValidation reaches `@objectstack/lint` through a dynamic import; load it
// here so the first load is paid during collection, never inside a case's timeout.
import '@objectstack/lint';

// ONE client for the whole file (see AppNavInspector.labelInherits-11196).
const client = vi.hoisted(() => ({
  list: async (type: string) =>
    type === 'object' ? [{ name: 'repairs_repair_ticket', label: 'Repair Ticket' }] : [],
}));

vi.mock('../useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));

import { AppNavInspector } from './AppNavInspector';

afterEach(cleanup);

const METADATA = {
  apps: [],
  objects: [{ name: 'repairs_repair_ticket', label: 'Repair Ticket' }],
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

const APP = { name: 'repair_center', label: 'Repair Center' };

function inspect(item: Record<string, unknown>) {
  const onPatch = vi.fn();
  render(
    <MetadataCtx.Provider value={METADATA as never}>
      <AppNavInspector
        type="app"
        name="repair_center"
        selection={{ kind: 'nav', id: 'navigation[0]' }}
        draft={{ ...APP, navigation: [item] }}
        onPatch={onPatch}
        onClearSelection={() => {}}
        locale="en-US"
        readOnly={false}
      />
    </MetadataCtx.Provider>,
  );
  return onPatch;
}

/**
 * The buffer after the single `onPatch` call: the inspector hands the editor a
 * top-key merge patch (`{ navigation }`), which the editor spreads over the draft.
 */
function writtenDraft(onPatch: ReturnType<typeof vi.fn>): Record<string, unknown> & { navigation: Array<Record<string, unknown>> } {
  expect(onPatch).toHaveBeenCalledTimes(1);
  return { ...APP, ...(onPatch.mock.calls[0][0] as { navigation: Array<Record<string, unknown>> }) };
}

/** Keys the item carries with an `undefined` value — invisible to JSON, seen by the live check. */
function undefinedKeys(item: Record<string, unknown>): string[] {
  return Object.keys(item).filter((k) => item[k] === undefined);
}

/** The live check the editor's banner reads, on the door a stored app opens through. */
async function liveIssues(draft: Record<string, unknown>) {
  return (await validateMetadataDraft('app', draft, undefined, { mode: 'edit' })).issues;
}

async function pick(label: string, option: RegExp) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('objectstack#38834 — AppNavInspector writes no undefined-valued key', () => {
  it('binding an Object writes no `object` key, and the buffer judges clean', async () => {
    const user = userEvent.setup();
    const onPatch = inspect({ id: 'nav_repairs', type: 'object', label: 'Repairs' });
    await user.click(screen.getByRole('combobox', { name: 'Object' }));
    await user.click(await screen.findByRole('option', { name: /repairs_repair_ticket/ }));
    const draft = writtenDraft(onPatch);
    const item = draft.navigation[0];
    expect(Object.prototype.hasOwnProperty.call(item, 'object')).toBe(false);
    expect(undefinedKeys(item)).toEqual([]);
    expect(item).toEqual({ id: 'nav_repairs', type: 'object', label: 'Repairs', objectName: 'repairs_repair_ticket' });
    expect(await liveIssues(draft)).toEqual([]);
  });

  it('a legacy `object` key is removed by the bind', async () => {
    const user = userEvent.setup();
    const onPatch = inspect({ id: 'nav_repairs', label: 'Repairs', object: 'legacy_ticket' });
    await user.click(screen.getByRole('combobox', { name: 'Object' }));
    await user.click(await screen.findByRole('option', { name: /repairs_repair_ticket/ }));
    const item = writtenDraft(onPatch).navigation[0];
    expect(Object.prototype.hasOwnProperty.call(item, 'object')).toBe(false);
    expect(item.objectName).toBe('repairs_repair_ticket');
    expect(undefinedKeys(item)).toEqual([]);
  });

  it('switching the type writes no undefined-valued key, and the buffer names no unrecognised key', async () => {
    const onPatch = inspect({ id: 'nav_home', type: 'page', label: 'Home', pageName: 'home' });
    await pick('Type', /^Object$/);
    const draft = writtenDraft(onPatch);
    const item = draft.navigation[0];
    expect(undefinedKeys(item)).toEqual([]);
    expect(item).toEqual({ id: 'nav_home', type: 'object', label: 'Home' });
    // The item has no Object yet, so `objectName` is rightly reported missing;
    // that is the ONLY issue, and no stale target key is named.
    expect(await liveIssues(draft)).toEqual([
      { path: 'navigation.0.objectName', message: expect.stringMatching(/expected string/) },
    ]);
  });

  it('setting a URL writes no `href` key', () => {
    const onPatch = inspect({ id: 'nav_docs', type: 'url', label: 'Docs', url: 'https://example.com' });
    fireEvent.change(screen.getByRole('textbox', { name: 'URL' }), { target: { value: 'https://example.org' } });
    const item = writtenDraft(onPatch).navigation[0];
    expect(Object.prototype.hasOwnProperty.call(item, 'href')).toBe(false);
    expect(undefinedKeys(item)).toEqual([]);
    expect(item.url).toBe('https://example.org');
  });

  it('CONTROL: a buffer carrying a real off-spec key is still refused', async () => {
    const issues = await liveIssues({
      ...APP,
      navigation: [{ id: 'nav_repairs', type: 'object', label: 'Repairs', objectName: 'repairs_repair_ticket', object: 'x' }],
    });
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.map((i) => i.message).join(' ')).toMatch(/object/);
  });
});
