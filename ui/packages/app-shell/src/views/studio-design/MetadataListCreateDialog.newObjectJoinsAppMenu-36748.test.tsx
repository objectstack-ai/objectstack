// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36748 — Studio's 新建对象 adds the new object to the menu of its
 * package's one app, after the object is live: the object's draft and publish,
 * then the app's draft (its stored menu plus the object's entry) and publish.
 * With no app nothing more is written; a refused menu save, or a failed read
 * of the package's apps, keeps the object and says so in a warning.
 *
 * objectstack#36904 — the create is the object list's (`MetadataListCreateDialog`),
 * the object designer having none; the REAL dialog over a recording client; the package list the menu
 * save reads (`GET /api/v1/packages/summary`) is a fetch stub.
 *
 * objectstack#36963 — the recording client also holds the published objects
 * and flows, so another writer can publish the create's name in the window
 * after its draft write: the create's `If-None-Match: *` publish is refused,
 * its draft taken back, and the refusal said as the name being taken.
 */

// Warmed at module top so the first load of the console's lazily loaded
// authoring code is paid during collection, not inside a test's clock.
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';

const PKG = 'com.test.visits';

const srv = vi.hoisted(() => ({
  apps: [] as Array<Record<string, unknown>>,
  appSave: null as null | (() => Promise<unknown>),
  appListFails: false,
  calls: [] as string[],
  appBodies: [] as Array<Record<string, unknown>>,
  /** objectstack#36963 — the published objects and flows, by `type:name`. */
  published: new Map<string, { name: string; label: string }>(),
  /** The receipt a create's draft write answers. */
  receipt: {} as Record<string, unknown>,
  /** Another writer publishes the create's name in the window after its draft write. */
  otherWriter: null as null | string,
  /** A publish refusal that is not a name conflict. */
  publishRefusal: null as null | Error,
}));

const mockClient = {
  list: vi.fn(async (type: string) => {
    if (type === 'app' && srv.appListFails) throw Object.assign(new Error('unavailable'), { status: 503 });
    if (type === 'app') return srv.apps;
    return [...srv.published].filter(([key]) => key.startsWith(`${type}:`)).map(([, row]) => row);
  }),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async (type: string) =>
    type === 'app'
      ? { effective: { name: 'visits', label: 'Visits', navigation: [] }, code: null }
      : { effective: null, code: null },
  ),
  getDraft: vi.fn(async () => null),
  save: vi.fn(async (type: string, name: string, body: Record<string, unknown>, options: Record<string, unknown>) => {
    srv.calls.push(`save ${type} ${options.mode}`);
    if (type === 'app') {
      srv.appBodies.push(body);
      if (srv.appSave) return srv.appSave();
      return {};
    }
    if (srv.otherWriter !== null) srv.published.set(`${type}:${name}`, { name, label: srv.otherWriter });
    return srv.receipt;
  }),
  publish: vi.fn(async (type: string, name: string, options: Record<string, unknown> = {}) => {
    srv.calls.push(`publish ${type}`);
    if (srv.publishRefusal) throw srv.publishRefusal;
    const key = `${type}:${name}`;
    if (options.ifNoneMatch === '*' && srv.published.has(key)) {
      throw Object.assign(new Error(`${key} was published by another writer.`), { status: 409, code: 'METADATA_CONFLICT' });
    }
    if (type !== 'app') srv.published.set(key, { name, label: 'ours' });
    return {};
  }),
  reset: vi.fn(async (type: string) => {
    srv.calls.push(`reset ${type}`);
    return {};
  }),
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});
vi.mock('./packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchPackageSummaries: vi.fn(async () => []),
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));

import { toast } from 'sonner';
import { MetadataListCreateDialog } from '../metadata-admin/MetadataListCreateDialog';
import { t, tFormat } from '../metadata-admin/i18n';

beforeEach(() => {
  vi.clearAllMocks();
  srv.apps = [];
  srv.appSave = null;
  srv.appListFails = false;
  srv.calls = [];
  srv.appBodies = [];
  srv.published = new Map();
  srv.receipt = {};
  srv.otherWriter = null;
  srv.publishRefusal = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      const body =
        path === '/api/v1/packages/summary'
          ? { success: true, data: [{ manifest: { id: PKG, name: 'Visits', version: '0.1.0' }, writable: true }] }
          : [];
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch,
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function createObject(label: string) {
  render(
    <MemoryRouter>
      <MetadataListCreateDialog type="object" open onOpenChange={() => {}} packageId={PKG} inPair={false} locale="en-US" onCreated={created} />
    </MemoryRouter>,
  );
  await screen.findByTestId('create-object-owd');
  const dialog = screen.getByRole('dialog');
  fireEvent.change(dialog.querySelectorAll('input')[0], { target: { value: label } });
  fireEvent.click(within(dialog).getByRole('button', { name: /^(create|创建)$/i }));
}

const created = vi.fn();

/** The object's name, as its draft was saved. */
const objectName = () => String(mockClient.save.mock.calls.find((c) => c[0] === 'object')?.[1]);

describe('新建对象 joins the package’s one app menu (objectstack#36748)', () => {
  it('the object goes live, then the app’s menu gains its entry and is published', async () => {
    srv.apps = [{ name: 'visits', label: 'Visits' }];
    await createObject('Visit');
    await waitFor(() =>
      expect(srv.calls).toEqual(['save object draft', 'publish object', 'save app draft', 'publish app']),
    );
    expect(srv.appBodies[0]?.navigation).toEqual([
      { id: `nav_${objectName()}`, type: 'object', objectName: objectName() },
    ]);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('a package with no app: only the object is written', async () => {
    await createObject('Visit');
    await waitFor(() => expect(srv.calls).toEqual(['save object draft', 'publish object']));
    // Settled: the create finished and asked for the package's apps.
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('app', { packageId: PKG }));
    expect(srv.calls).toEqual(['save object draft', 'publish object']);
  });

  it('a refused menu save keeps the object and says so in a warning', async () => {
    srv.apps = [{ name: 'visits', label: 'Visits' }];
    srv.appSave = () => Promise.reject(Object.assign(new Error('conflict'), { status: 409, code: 'METADATA_CONFLICT' }));
    await createObject('Visit');
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
        expect.stringMatching(/^“Visit” was created, but it could not be added to the menu of “Visits”: The app has unpublished changes in App Studio\. /),
      ));
    expect(srv.calls).toEqual(['save object draft', 'publish object', 'save app draft']);
    // The object is created all the same: the list opens it.
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('a failed read of the package’s apps keeps the object, warns, and draws no refusal over it', async () => {
    srv.appListFails = true;
    await createObject('Visit');
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
        expect.stringMatching(/^“Visit” was created, but it could not be added to its app’s menu: /),
      ));
    expect(srv.calls).toEqual(['save object draft', 'publish object']);
    expect(created).toHaveBeenCalledTimes(1);
    // The create's own refusal strip is not drawn over the live object.
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('studio-refusal')).toBeNull();
  });
});

describe('a create published over by another writer in the window says the name is taken (objectstack#36963)', () => {
  const RECEIPT = 'sha256:the-create-draft';

  function renderCreate(type: 'object' | 'flow', onOpenExisting?: (path: string) => void) {
    render(
      <MemoryRouter>
        <MetadataListCreateDialog
          type={type}
          open
          onOpenChange={() => {}}
          packageId={PKG}
          inPair={false}
          locale="en-US"
          onCreated={created}
          onOpenExisting={onOpenExisting}
        />
      </MemoryRouter>,
    );
  }

  async function createFlow(label: string) {
    renderCreate('flow');
    fireEvent.click(screen.getByTestId('create-flow-preset-manual'));
    fireEvent.change(screen.getByLabelText(t('engine.studio.auto.nameLabel', 'en-US')), { target: { value: label } });
    fireEvent.click(screen.getByRole('button', { name: t('engine.studio.createLive', 'en-US') }));
  }

  const publishOptions = (type: string) => mockClient.publish.mock.calls.find((c) => c[0] === type)?.[2];

  it('PIN — an object: refused, their object stays live, the draft is taken back pinned to its receipt, and the dialog says the name is taken', async () => {
    srv.receipt = { version: RECEIPT };
    srv.otherWriter = 'Their visit';
    const onOpenExisting = vi.fn();
    renderCreate('object', onOpenExisting);
    await screen.findByTestId('create-object-owd');
    const dialog = screen.getByRole('dialog');
    fireEvent.change(dialog.querySelectorAll('input')[0], { target: { value: 'Visit' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^(create|创建)$/i }));

    const notice = await screen.findByTestId('object-create-taken');
    const name = objectName();
    expect(notice).toHaveTextContent(tFormat('engine.studio.data.createTaken', 'en-US', { label: 'Their visit', name }));
    expect(srv.calls).toEqual(['save object draft', 'publish object', 'reset object']);
    // The publish asserted no live row, beside the draft pin, and was refused.
    expect(publishOptions('object')).toMatchObject({ packageId: PKG, draftVersion: RECEIPT, ifNoneMatch: '*' });
    expect(srv.published.get(`object:${name}`)).toEqual({ name, label: 'Their visit' });
    // The create's own draft is taken back, and only while it is still the create's.
    expect(mockClient.reset).toHaveBeenCalledWith('object', name, { state: 'draft', packageId: PKG, ifMatch: RECEIPT });
    // The form stays open on the create; nothing is announced, joined or opened.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(created).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByText(/published by another writer/)).toBeNull();
    // The holder is in this package: Open goes to it.
    fireEvent.click(screen.getByTestId('object-create-open-existing'));
    expect(onOpenExisting).toHaveBeenCalledWith(`/studio/${PKG}/metadata/object/${name}`);
  });

  it('PIN — a flow: refused the same way and said in the flow’s own taken-name sentence', async () => {
    srv.receipt = { version: RECEIPT };
    srv.otherWriter = 'Their escalation';
    await createFlow('Escalate');
    const notice = await screen.findByTestId('flow-create-taken');
    expect(notice).toHaveTextContent(
      tFormat('engine.studio.auto.createTaken', 'en-US', { label: 'Their escalation', name: 'escalate' }),
    );
    expect(srv.calls).toEqual(['save flow draft', 'publish flow', 'reset flow']);
    expect(publishOptions('flow')).toMatchObject({ draftVersion: RECEIPT, ifNoneMatch: '*' });
    expect(srv.published.get('flow:escalate')).toEqual({ name: 'escalate', label: 'Their escalation' });
    expect(mockClient.reset).toHaveBeenCalledWith('flow', 'escalate', { state: 'draft', packageId: PKG, ifMatch: RECEIPT });
    expect(created).not.toHaveBeenCalled();
  });

  it('CONTROL — no write in the window: the publish carries both pins and the object goes live', async () => {
    srv.receipt = { version: RECEIPT };
    await createObject('Visit');
    await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
    expect(publishOptions('object')).toMatchObject({ draftVersion: RECEIPT, ifNoneMatch: '*' });
    expect(srv.published.get(`object:${objectName()}`)).toEqual({ name: objectName(), label: 'ours' });
    expect(mockClient.reset).not.toHaveBeenCalled();
    expect(screen.queryByTestId('object-create-taken')).toBeNull();
  });

  it('CONTROL — a publish refusal that is not a name conflict keeps the door’s refusal, not the taken-name notice', async () => {
    srv.publishRefusal = Object.assign(new Error('The object has no record sharing.'), { status: 422, code: 'VALIDATION_ERROR' });
    await createObject('Visit');
    expect(await screen.findByText(/The object has no record sharing\./)).toBeInTheDocument();
    expect(screen.queryByTestId('object-create-taken')).toBeNull();
    expect(srv.calls).toEqual(['save object draft', 'publish object', 'reset object']);
    expect(created).not.toHaveBeenCalled();
  });
});
