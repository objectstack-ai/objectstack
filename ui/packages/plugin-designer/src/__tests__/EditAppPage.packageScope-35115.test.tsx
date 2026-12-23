// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35115 — the app wizard saves a packaged app at its package.
 *
 * `EditAppPage` reads the stored app at the package the served app came from
 * (`getAuthoredItem('app', name, { packageId })`, objectstack#35054), but its
 * save called `client.meta.saveItem('app', name, body)` with no package, so
 * the write went to the package-less address (no `?package=`) while the row it
 * edited belongs to a package. The save now names the same package
 * (`{ packageId }`, sent as `?package=`); a package-less app, and an app
 * served with the server's `sys_metadata` sentinel, keep the package-less
 * address for both the read and the save.
 *
 * Direction, written before the run: with the save left package-less (the
 * unmodified tree) the packaged case goes RED on the save's options while the
 * package-less case stays GREEN.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const saveItem = vi.fn().mockResolvedValue({});
const getAuthoredItem = vi.fn();
const apps: Record<string, unknown>[] = [];
const navigate = vi.fn();
const route = { search: '' };

vi.mock('react-router-dom', () => ({
  useParams: () => ({ editAppName: 'qa_scope_app' }),
  useNavigate: () => navigate,
  useSearchParams: () => [new URLSearchParams(route.search)],
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useAdapter: () => ({ getClient: () => ({ meta: { saveItem } }), getAuthoredItem }),
    useMetadata: () => ({ apps, objects: [], refresh: () => Promise.resolve() }),
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { EditAppPage } from '../pages/EditAppPage';

/** The app as its author stored it. */
const STORED = { name: 'qa_scope_app', label: 'QA Scope App', icon: 'sparkles', navigation: [] };

const next = () => fireEvent.click(screen.getByTestId('wizard-next'));

/** Open the wizard on the served app, edit the description and complete it. */
async function editAndSave(served: Record<string, unknown>) {
  apps.push(served);
  getAuthoredItem.mockResolvedValue(STORED);
  render(<EditAppPage />);
  await screen.findByTestId('edit-app-page');
  fireEvent.change(screen.getByTestId('app-description-input'), { target: { value: 'Edited description' } });
  next(); // → objects
  next(); // → navigation
  next(); // → branding
  fireEvent.click(screen.getByTestId('wizard-complete'));
  await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(1));
  return saveItem.mock.calls[0] as unknown[];
}

beforeEach(() => {
  saveItem.mockClear();
  getAuthoredItem.mockReset();
  navigate.mockClear();
  route.search = '';
  apps.length = 0;
});
afterEach(() => cleanup());

describe('EditAppPage saves the app at its package (objectstack#35115)', () => {
  it('a packaged app is read and saved at its package', async () => {
    const call = await editAndSave({ ...STORED, _packageId: 'com.qa.scope' });
    expect(getAuthoredItem).toHaveBeenCalledWith('app', 'qa_scope_app', { packageId: 'com.qa.scope' });
    expect(call[3]).toEqual({ packageId: 'com.qa.scope' });
    // Control: the save is the app, with the edit.
    expect(call.slice(0, 2)).toEqual(['app', 'qa_scope_app']);
    expect((call[2] as Record<string, unknown>).description).toBe('Edited description');
  });

  it('a package-less app is read and saved with no package', async () => {
    const call = await editAndSave({ ...STORED });
    expect(getAuthoredItem).toHaveBeenCalledWith('app', 'qa_scope_app', {});
    expect(call).toHaveLength(3);
    expect(call.slice(0, 2)).toEqual(['app', 'qa_scope_app']);
  });

  it('an app served with the sys_metadata sentinel names no package on the read or the save', async () => {
    const call = await editAndSave({ ...STORED, _packageId: 'sys_metadata' });
    expect(getAuthoredItem).toHaveBeenCalledWith('app', 'qa_scope_app', {});
    expect(call).toHaveLength(3);
  });
});

/**
 * objectstack#43777 — two packages may each ship an app of one name. The page
 * found the app by its name alone, so Edit on the second one opened, and
 * saved, the first.
 */
describe('EditAppPage edits the app its address names, of two with one name', () => {
  const FIRST = { ...STORED, label: 'First', _packageId: 'com.qa.first' };
  const SECOND = { ...STORED, label: 'Second', _packageId: 'com.qa.second' };

  /** The distinct reads: the harness hands over a new adapter per render, so one read repeats. */
  const reads = () => [...new Set(getAuthoredItem.mock.calls.map((call) => JSON.stringify(call)))].map((r) => JSON.parse(r));

  it('`?package=` names the app that is read, saved and opened after the save', async () => {
    apps.push(FIRST);
    route.search = '?package=com.qa.second';
    const call = await editAndSave(SECOND);
    expect(reads()).toEqual([['app', 'qa_scope_app', { packageId: 'com.qa.second' }]]);
    expect(call[3]).toEqual({ packageId: 'com.qa.second' });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/apps/com.qa.second'));
  });

  it('a package\'s second app returns to its name, since the package id opens the first', async () => {
    apps.push(FIRST, { name: 'qa_main_app', label: 'Main', _packageId: 'com.qa.second' });
    route.search = '?package=com.qa.second';
    const call = await editAndSave(SECOND);
    expect(call[3]).toEqual({ packageId: 'com.qa.second' });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/apps/qa_scope_app'));
  });

  it('an address with no package edits the app no package owns', async () => {
    apps.push(FIRST);
    const call = await editAndSave({ ...STORED, label: 'Local' });
    expect(reads()).toEqual([['app', 'qa_scope_app', {}]]);
    expect(call).toHaveLength(3);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/apps/qa_scope_app'));
  });

  it('a package that ships no such app opens nothing, never another package\'s app', () => {
    apps.push(FIRST, SECOND);
    route.search = '?package=com.qa.gone';
    render(<EditAppPage />);
    expect(screen.getByTestId('edit-app-not-found')).toBeTruthy();
    expect(getAuthoredItem).not.toHaveBeenCalled();
  });

  it('an unshared app returns to its name after the save, as before', async () => {
    await editAndSave({ ...STORED, _packageId: 'com.qa.scope' });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/apps/qa_scope_app'));
  });
});
