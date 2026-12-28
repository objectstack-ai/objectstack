// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0054 testability proofs for the package OWD overview (objectui#2505):
 *   1. list render     — every package object appears with its OWD baseline.
 *   2. edit → draft     — a changed row saves as that object's package draft.
 *   3. controlled_by_parent — master link shown.
 *   4. read-only        — badges only, no editing affordances.
 *   5. deep-link        — the highlighted object's row is marked.
 *
 * Drives the REAL component against a fake metadata client that behaves like
 * the server (list ∪ drafts, layered read-back, save records the payload).
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The first load is paid at collection, not inside a case's timeout.
import '@objectstack/formula/eval-permissions';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';
import { t, tFormat } from '../metadata-admin/i18n';
import { PackageOwdOverviewPanel } from './PackageOwdOverviewPanel';
import { StudioSaveHarness } from './__tests__/studioSaveHarness';

const en = (key: string) => t(key, 'en-US');

/** What the "who can see" dial says; the dials are the shared Select (objectui#11865). */
const UNSET = en('engine.studio.settings.sharingUnset');
const OWNER = en('engine.studio.settings.whoOwner');
const EVERYONE = en('engine.studio.settings.whoEveryone');

/** Pick a dial's option by its label, through the trigger, as a user does. */
async function pickOwd(testId: string, label: string): Promise<void> {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'ArrowDown' });
  const listbox = await screen.findByRole('listbox');
  fireEvent.click(within(listbox).getByRole('option', { name: label }));
}

interface Server {
  /** Merged object bodies keyed by name (what layered() returns as `effective`). */
  objects: Record<string, Record<string, unknown>>;
  /** Draft-only object names (appear via listDrafts, not list). */
  draftOnly: string[];
  saved: Array<{ name: string; body: Record<string, unknown>; opts?: Record<string, unknown> }>;
}

function makeClient(server: Server) {
  return {
    list: async (type: string) => {
      if (type !== 'object') return [];
      return Object.entries(server.objects).map(([name, body]) => ({ name, label: body.label ?? name }));
    },
    listDrafts: async () => server.draftOnly.map((name) => ({ name })),
    layered: async (_type: string, name: string) => ({ effective: server.objects[name] ?? {}, code: null }),
    publish: async () => ({}),
    reset: async () => ({}),
    getDraft: async () => null,
    save: async (_type: string, name: string, body: Record<string, unknown>, opts?: Record<string, unknown>) => {
      server.saved.push({ name, body, opts });
      server.objects[name] = body; // reopen reads it back
      return body;
    },
  } as any;
}

function freshServer(): Server {
  return {
    objects: {
      crm_account: { name: 'crm_account', label: 'Account', sharingModel: 'public_read_write' },
      crm_contact: { name: 'crm_contact', label: 'Contact', sharingModel: 'private' },
      crm_case: {
        name: 'crm_case',
        label: 'Case',
        sharingModel: 'controlled_by_parent',
        fields: { account: { type: 'master_detail', reference: 'crm_account', required: true } },
      },
    },
    draftOnly: [],
    saved: [],
  };
}

function renderPanel(server: Server, extra: Partial<React.ComponentProps<typeof PackageOwdOverviewPanel>> = {}) {
  return render(
    <StudioSaveHarness><PackageOwdOverviewPanel
      client={makeClient(server)}
      packageId="com.example.showcase"
      locale="en-US"
      {...extra}
    /></StudioSaveHarness>,
  );
}

beforeEach(() => {
  // jsdom has no layout — stub the scroll used by the deep-link highlight.
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe('PackageOwdOverviewPanel — list render', () => {
  it('lists every package object with its OWD baseline value', async () => {
    renderPanel(freshServer());
    await screen.findByTestId('owd-row-crm_account');
    expect(screen.getByTestId('owd-row-crm_contact')).toBeTruthy();
    expect(screen.getByTestId('owd-row-crm_case')).toBeTruthy();
    expect(screen.getByTestId('owd-internal-crm_account').textContent).toBe(EVERYONE);
    expect(screen.getByTestId('owd-edit-crm_account').textContent).toBe(EVERYONE);
    expect(screen.getByTestId('owd-internal-crm_contact').textContent).toBe(OWNER);
    // Who can edit is never wider than who can see, so there is nothing to choose.
    expect(screen.getByTestId('owd-edit-crm_contact').textContent).toBe(OWNER);
    expect(screen.getByTestId('owd-edit-crm_contact')).toBeDisabled();
  });

  it('includes draft-only objects from listDrafts', async () => {
    const server = freshServer();
    server.draftOnly = ['crm_new'];
    server.objects.crm_new = {}; // no published baseline, but layered returns {} → row still renders
    renderPanel(server);
    expect(await screen.findByTestId('owd-row-crm_new')).toBeTruthy();
  });
});

describe('PackageOwdOverviewPanel — edit → per-object draft', () => {
  it('saves only the changed object as a package-scoped draft', async () => {
    const server = freshServer();
    renderPanel(server);
    await screen.findByTestId('owd-row-crm_contact');

    // No changes → the top bar draws no Save (objectstack#36511).
    expect(screen.queryByTestId('studio-save')).toBeNull();

    // Widen crm_contact private → public_read.
    await pickOwd('owd-internal-crm_contact', EVERYONE);
    expect(screen.getByTestId('owd-dirty-crm_contact')).toBeTruthy();
    expect(screen.getByTestId('studio-save')).toBeEnabled();

    fireEvent.click(await screen.findByTestId('studio-save'));
    await waitFor(() => expect(server.saved.length).toBe(1));
    expect(server.saved[0].name).toBe('crm_contact');
    expect(server.saved[0].body.sharingModel).toBe('public_read');
    expect(server.saved[0].opts).toMatchObject({ mode: 'draft', packageId: 'com.example.showcase' });
    // Untouched objects are not written.
    expect(server.saved.every((s) => s.name !== 'crm_account')).toBe(true);
  });

  it('drops the key when a model is cleared back to unset', async () => {
    const server = freshServer();
    renderPanel(server);
    await screen.findByTestId('owd-row-crm_account');
    await pickOwd('owd-internal-crm_account', UNSET);
    fireEvent.click(await screen.findByTestId('studio-save'));
    await waitFor(() => expect(server.saved.length).toBe(1));
    expect('sharingModel' in server.saved[0].body).toBe(false);
  });
});

describe('PackageOwdOverviewPanel — controlled_by_parent', () => {
  it('shows the master link', async () => {
    renderPanel(freshServer());
    await screen.findByTestId('owd-row-crm_case');
    const master = screen.getByTestId('owd-master-crm_case');
    // objectstack#33864 — the master is named by its label, not its name.
    expect(master.textContent).toBe(tFormat('engine.studio.owd.byParent', 'en-US', { master: 'Account' }));
  });
});

/**
 * objectstack#33864 — "By parent → …" names the master object by its label
 * (`ux-conventions.labels-over-machine-names`): this package's own object as
 * the table reads it, else the served object's label, else the machine name.
 */
describe('PackageOwdOverviewPanel — the master is named by its label (objectstack#33864)', () => {
  function servedObjects(objects: unknown[]): MetadataContextValue {
    return {
      apps: [],
      objects,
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
      getTypeStatus: () => 'ready',
    };
  }
  const byParent = (master: string) => tFormat('engine.studio.owd.byParent', 'en-US', { master });

  /** A package that holds only the detail: its master lives in another package. */
  function detailOnly(): Server {
    const server = freshServer();
    delete server.objects.crm_account;
    return server;
  }

  // This package's own master is pinned by 'shows the master link' above.
  it("a master outside this package reads as the served object's label", async () => {
    render(
      <MetadataCtx.Provider value={servedObjects([{ name: 'crm_account', label: 'Customer Account' }])}>
        <StudioSaveHarness><PackageOwdOverviewPanel client={makeClient(detailOnly())} packageId="com.example.showcase" locale="en-US" /></StudioSaveHarness>
      </MetadataCtx.Provider>,
    );
    expect(await screen.findByTestId('owd-master-crm_case')).toHaveTextContent(byParent('Customer Account'));
  });

  it('CONTROL: a master no read can label is named by its machine name', async () => {
    renderPanel(detailOnly());
    expect(await screen.findByTestId('owd-master-crm_case')).toHaveTextContent(byParent('crm_account'));
  });
});

describe('PackageOwdOverviewPanel — read-only', () => {
  it('renders badges only, with no editing affordances', async () => {
    renderPanel(freshServer(), { readOnly: true });
    await screen.findByTestId('owd-row-crm_account');
    expect(screen.queryByTestId('studio-save')).toBeNull();
    expect(screen.queryByTestId('owd-internal-crm_account')).toBeNull();
    // Both answers are still shown as text, each in its column.
    const row = within(screen.getByTestId('owd-row-crm_account'));
    expect(row.getAllByText(EVERYONE)).toHaveLength(2);
  });
});

describe('PackageOwdOverviewPanel — the line for a customer with one company', () => {
  it('stands under the table where a row offers own company', async () => {
    renderPanel(freshServer());
    await screen.findByTestId('owd-row-crm_account');
    expect(screen.getByTestId('owd-company-note')).toHaveTextContent(t('engine.studio.settings.whoCompanyNote', 'en-US'));
  });

  it('is absent where no row offers it, and where a read-only package shows no such value', async () => {
    const parentOnly = freshServer();
    parentOnly.objects = { crm_case: parentOnly.objects.crm_case! };
    const { unmount } = renderPanel(parentOnly);
    await screen.findByTestId('owd-row-crm_case');
    expect(screen.queryByTestId('owd-company-note')).toBeNull();
    unmount();

    renderPanel(freshServer(), { readOnly: true });
    await screen.findByTestId('owd-row-crm_account');
    expect(screen.queryByTestId('owd-company-note')).toBeNull();
  });

  it('stands in a read-only package that has such a value', async () => {
    const server = freshServer();
    server.objects.crm_account!.sharingModel = 'company_read';
    renderPanel(server, { readOnly: true });
    await screen.findByTestId('owd-row-crm_account');
    expect(screen.getByTestId('owd-company-note')).toBeTruthy();
  });
});

describe('PackageOwdOverviewPanel — deep-link highlight', () => {
  it('marks the highlighted object row', async () => {
    renderPanel(freshServer(), { highlightObject: 'crm_contact' });
    const row = await screen.findByTestId('owd-row-crm_contact');
    expect(row.className).toMatch(/bg-primary/);
  });
});

describe('PackageOwdOverviewPanel — onDirtyChange contract (objectui#2600)', () => {
  it('reports dirty transitions and resets to clean on unmount', async () => {
    const onDirtyChange = vi.fn();
    const { unmount } = renderPanel(freshServer(), { onDirtyChange });
    await screen.findByTestId('owd-row-crm_contact');
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    await pickOwd('owd-internal-crm_contact', EVERYONE);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    // Reverting the edit back to the baseline reports clean again.
    await pickOwd('owd-internal-crm_contact', OWNER);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    // Dirty again, then unmount — a deliberately-discarded panel must clear
    // the host's guard by itself (same contract as PermissionMatrixEditPage).
    await pickOwd('owd-internal-crm_contact', EVERYONE);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('reports clean after a successful save (edits become the new baseline)', async () => {
    const onDirtyChange = vi.fn();
    const server = freshServer();
    renderPanel(server, { onDirtyChange });
    await screen.findByTestId('owd-row-crm_contact');

    await pickOwd('owd-internal-crm_contact', EVERYONE);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(await screen.findByTestId('studio-save'));
    await waitFor(() => expect(server.saved.length).toBe(1));
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
  });
});
