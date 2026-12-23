// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38149 — the console's create-app route saves the wizard's new
 * app into a package the author picks first (`ConsoleCreateAppPage.tsx`):
 * a draft in that package under the first-write pin, then that item's
 * publish. Cancel writes nothing and answers the wizard "not saved".
 *
 * The wizard is a stub that hands its finished app to `saveApp` (the
 * wizard's own steps are plugin-designer's subject); the writes go through a
 * REAL `MetadataClient` over an in-memory server recording each one.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The source under test reaches `celAuthoring`'s dynamic `@objectstack/lint`
// import; its first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
// It also reaches `ToolBindingFields`' dynamic `@objectstack/metadata-core` import:
// paid here, at collection, never inside a test's clock.
import '@objectstack/metadata-core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MetadataClient } from '@object-ui/data-objectstack';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';

type Write = { method: string; path: string; mode: string | null; packageId: string | null; ifNoneMatch: string | null };
const server = {
  writes: [] as Write[],
  /** objectstack#40125 — each PUT's `?createOnly=` values, in order. */
  createOnly: [] as string[][],
  /**
   * objectstack#40125 — the apps the package already holds, name to label
   * (`undefined` = none of its own): a create's PUT over one is refused, and
   * the package's published list serves them.
   */
  taken: new Map<string, string | undefined>(),
  /**
   * objectstack#36963 — apps another writer publishes between this create's
   * draft write and its publish, name to label: the publish's arrival lands
   * them in `taken` first, so a publish asserting `If-None-Match: *` is
   * refused, and one asserting nothing replaces them.
   */
  publishedInWindow: new Map<string, string | undefined>(),
  /** objectstack#37440 — each publish body's `draftVersion`, in order. */
  publishDraftVersions: [] as Array<string | undefined>,
  /** objectstack#43060 — the draft write's 200 carries an advisory finding. */
  draftAdvisory: false,
  /** Each draft discard: its path, `?state=`, `?package=` and `If-Match`. */
  discards: [] as Array<{ path: string; state: string | null; packageId: string | null; ifMatch: string | null }>,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  if (method === 'PUT' || method === 'POST') {
    if (method === 'PUT') {
      const createOnly = url.searchParams.getAll('createOnly');
      server.createOnly.push(createOnly);
      const name = decodeURIComponent(url.pathname.split('/').pop() ?? '');
      if (createOnly.includes('true') && server.taken.has(name)) {
        return json(409, {
          error: 'conflict',
          code: 'METADATA_CONFLICT',
          message: `app/${name}: this save is a create (createOnly), but "${name}" is held`,
          currentVersion: 'hmac-sha256:held',
        });
      }
    }
    server.writes.push({
      method,
      path: url.pathname,
      mode: url.searchParams.get('mode'),
      packageId: url.searchParams.get('package'),
      ifNoneMatch: new Headers(init?.headers).get('If-None-Match'),
    });
    const published = method === 'POST' && url.pathname.match(/^\/api\/v1\/meta\/app\/([^/]+)\/publish$/);
    if (published) {
      const name = decodeURIComponent(published[1]);
      server.publishDraftVersions.push((JSON.parse(String(init?.body ?? '{}')) as { draftVersion?: string }).draftVersion);
      if (server.publishedInWindow.has(name)) {
        server.taken.set(name, server.publishedInWindow.get(name));
        server.publishedInWindow.delete(name);
        if (new Headers(init?.headers).get('If-None-Match') === '*') {
          return json(409, {
            error: 'conflict',
            code: 'METADATA_CONFLICT',
            message: `app/${name}: this save asserted that no active row exists, but one does`,
            currentVersion: 'hmac-sha256:theirs',
          });
        }
      }
    }
    return json(200, {
      success: true,
      version: 'hmac-sha256:v1',
      seq: 1,
      state: method === 'PUT' ? 'draft' : 'active',
      ...(method === 'PUT' && server.draftAdvisory ? { advisories: [DRAFT_ADVISORY] } : {}),
    });
  }
  if (method === 'GET' && url.pathname === '/api/v1/meta/app') {
    return json(200, [...server.taken].map(([name, label]) => (label === undefined ? { name } : { name, label })));
  }
  if (method === 'GET' && url.pathname === '/api/v1/meta/_drafts') return json(200, []);
  if (method === 'DELETE') {
    server.discards.push({
      path: url.pathname,
      state: url.searchParams.get('state'),
      packageId: url.searchParams.get('package'),
      ifMatch: new Headers(init?.headers).get('If-Match'),
    });
    return json(200, { success: true });
  }
  return json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
}

const client = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('../../views/metadata-admin/useMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client.current,
}));

vi.mock('../../views/studio-design/packages-io.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
}));
vi.mock('../../views/studio-design/packageSummaryRead.js', () => ({
  fetchPackageSummaries: async () => [{ id: 'app.alpha', name: 'Alpha', writable: true, namespace: 'alpha' }],
}));

/** The wizard, cut to its last step: Finish hands the app to `saveApp`. */
vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  CreateAppPage: ({ saveApp }: { saveApp?: (name: string, app: Record<string, unknown>) => Promise<boolean> }) => {
    const [answer, setAnswer] = React.useState<string>('');
    return (
      <div>
        <button
          type="button"
          onClick={() =>
            void saveApp?.('crm_lite', { name: 'crm_lite', label: 'CRM Lite' }).then(
              (ok) => setAnswer(String(ok)),
              (err: unknown) => setAnswer(`refused: ${err instanceof Error ? err.message : String(err)}`),
            )
          }
        >
          finish
        </button>
        <output data-testid="wizard-answer">{answer}</output>
      </div>
    );
  },
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));

import { toast } from 'sonner';
import { emitSaveAdvisories } from '../../providers/saveAdvisoryToast';
import { DRAFT_ADVISORY, advisoryT } from '../../views/studio-design/__tests__/draftAdvisory-43060';
import { ConsoleCreateAppPage } from '../ConsoleCreateAppPage';

beforeEach(() => {
  server.writes = [];
  server.createOnly = [];
  server.taken.clear();
  server.publishedInWindow.clear();
  server.publishDraftVersions = [];
  server.discards = [];
  server.draftAdvisory = false;
  vi.mocked(toast.warning).mockClear();
  client.current = new MetadataClient({
    baseUrl: '',
    fetch: vi.fn(serve) as unknown as typeof fetch,
    onSaveAdvisory: (ev) => emitSaveAdvisories(ev, advisoryT, toast),
  });
});
afterEach(() => cleanup());

describe('the console create-app route asks for the package (objectstack#38149)', () => {
  it('the chosen package takes the draft under the first-write pin, then its publish', async () => {
    render(<ConsoleCreateAppPage />);
    fireEvent.click(screen.getByText('finish'));
    const dialog = await screen.findByTestId('package-create-ask');
    expect(server.writes).toEqual([]);
    fireEvent.click(await within(dialog).findByTestId('package-create-ask-option-app.alpha'));
    fireEvent.click(within(dialog).getByTestId('package-create-ask-continue'));
    await waitFor(() => expect(screen.getByTestId('wizard-answer')).toHaveTextContent('true'));
    expect(server.writes).toEqual([
      { method: 'PUT', path: '/api/v1/meta/app/crm_lite', mode: 'draft', packageId: 'app.alpha', ifNoneMatch: '*' },
      // objectstack#36963 — the publish is a create's: `If-None-Match: *`.
      { method: 'POST', path: '/api/v1/meta/app/crm_lite/publish', mode: null, packageId: 'app.alpha', ifNoneMatch: '*' },
    ]);
    // objectstack#37440 — beside the draft pin: the receipt the draft write answered.
    expect(server.publishDraftVersions).toEqual(['hmac-sha256:v1']);
  });

  it('Cancel writes nothing, and the wizard is told the app was not saved', async () => {
    render(<ConsoleCreateAppPage />);
    fireEvent.click(screen.getByText('finish'));
    fireEvent.click(within(await screen.findByTestId('package-create-ask')).getByTestId('package-create-ask-cancel'));
    await waitFor(() => expect(screen.getByTestId('wizard-answer')).toHaveTextContent('false'));
    expect(server.writes).toEqual([]);
  });
});

describe('the console create-app route is a create: createOnly, and the door\'s refusal (objectstack#40125)', () => {
  async function finishInto(packageId: string) {
    render(<ConsoleCreateAppPage />);
    fireEvent.click(screen.getByText('finish'));
    const dialog = await screen.findByTestId('package-create-ask');
    fireEvent.click(await within(dialog).findByTestId(`package-create-ask-option-${packageId}`));
    fireEvent.click(within(dialog).getByTestId('package-create-ask-continue'));
  }

  it('the draft carries createOnly=true, once, beside the first-write pin', async () => {
    await finishInto('app.alpha');
    await waitFor(() => expect(screen.getByTestId('wizard-answer')).toHaveTextContent('true'));
    expect(server.createOnly).toEqual([['true']]);
  });

  it('a name the package holds is refused 409 METADATA_CONFLICT: the wizard is told in the taken-name sentence naming the holder\'s label, nothing is published', async () => {
    server.taken.set('crm_lite', 'Field Operations');
    await finishInto('app.alpha');
    const sentence =
      'This package already has an item of type Application with the identifier “crm_lite”: Field Operations. Open it, or choose another identifier.';
    await waitFor(() => expect(screen.getByTestId('wizard-answer').textContent).toBe(`refused: ${sentence}`));
    expect(server.writes).toEqual([]);
  });

  it('a holder with no label of its own is named once, by its identifier, never twice', async () => {
    server.taken.set('crm_lite', undefined);
    await finishInto('app.alpha');
    await waitFor(() => expect(screen.getByTestId('wizard-answer').textContent).toBe(
      'refused: This package already has an item of type Application with the identifier “crm_lite”. Open it, or choose another identifier.',
    ));
    expect(screen.getByTestId('wizard-answer').textContent!.split('crm_lite')).toHaveLength(2);
    expect(server.writes).toEqual([]);
  });
});

describe('the console create-app route\'s publish is a create: If-None-Match: * (objectstack#36963)', () => {
  async function finishInto(packageId: string) {
    render(<ConsoleCreateAppPage />);
    fireEvent.click(screen.getByText('finish'));
    const dialog = await screen.findByTestId('package-create-ask');
    fireEvent.click(await within(dialog).findByTestId(`package-create-ask-option-${packageId}`));
    fireEvent.click(within(dialog).getByTestId('package-create-ask-continue'));
  }

  it('PIN: an app another writer publishes in the window refuses the publish; the create\'s draft is taken back and the wizard is told the name is taken', async () => {
    server.publishedInWindow.set('crm_lite', 'Field Operations');
    await finishInto('app.alpha');
    await waitFor(() => expect(screen.getByTestId('wizard-answer').textContent).toBe(
      'refused: This package already has an item of type Application with the identifier “crm_lite”: Field Operations. Open it, or choose another identifier.',
    ));
    expect(server.writes.map((w) => [w.method, w.ifNoneMatch])).toEqual([['PUT', '*'], ['POST', '*']]);
    expect(server.publishDraftVersions).toEqual(['hmac-sha256:v1']);
    expect(server.discards).toEqual([
      { path: '/api/v1/meta/app/crm_lite', state: 'draft', packageId: 'app.alpha', ifMatch: 'hmac-sha256:v1' },
    ]);
  });
});

describe('the console create-app route: a finding on the draft write waits for the publish (objectstack#43060)', () => {
  async function finish() {
    server.draftAdvisory = true;
    render(<ConsoleCreateAppPage />);
    fireEvent.click(screen.getByText('finish'));
    const dialog = await screen.findByTestId('package-create-ask');
    fireEvent.click(await within(dialog).findByTestId('package-create-ask-option-app.alpha'));
    fireEvent.click(within(dialog).getByTestId('package-create-ask-continue'));
  }

  it('publish refused: the wizard is told, and no "Saved" toast shows', async () => {
    server.publishedInWindow.set('crm_lite', 'Field Operations');
    await finish();
    await waitFor(() => expect(screen.getByTestId('wizard-answer')).toHaveTextContent(/^refused: /));
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('publish landed: the finding is told once, as "Published"', async () => {
    await finish();
    await waitFor(() => expect(screen.getByTestId('wizard-answer')).toHaveTextContent('true'));
    expect(vi.mocked(toast.warning).mock.calls.map(([title]) => title)).toEqual([
      'Published — the authoring check raised 1 advisory finding(s)',
    ]);
  });
});
