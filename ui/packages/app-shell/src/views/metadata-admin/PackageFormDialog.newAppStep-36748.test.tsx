// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36748 — `PackageFormDialog` handed a `newApp` step
 * (`newAppStep`, `studio-design/newAppDoor.ts`) ends with an app.
 *
 *  1. (objectstack#37134) The step is offered as 「同时创建应用」 / "Also
 *     create an app", ticked by default, on the create-package dialog's own
 *     face: the app-worded dialog went with the Studio home's 「新建应用」
 *     door (objectstack#36908), and the one create-package dialog now
 *     carries the choice.
 *  2. One confirm creates the package AND its app: the package `POST`, the
 *     app's draft under the first-write pin, then that one app's publish
 *     (objectstack#36511: a human-created item is live at once). The author
 *     lands in the new package's Studio, whose way back names the app, and
 *     「‹ Back to app」 opens it.
 *  3. A taken app name refuses the whole confirm and writes nothing.
 *
 * The door's first host, the Studio home, was removed (objectstack#36908);
 * the dialog's `newApp` branch and `newAppDoor.ts` stay for the one-step
 * 「新建应用」 of the create-package dialog (objectstack#37134). These cases
 * moved off the home onto the dialog itself, mounted as that home mounted it:
 * create mode, `newApp={newAppStep(client, locale)}`, and Studio on the new
 * package after save.
 *
 * objectstack#37134 — the create-package dialog (`CreatePackageDialog`, the
 * one every create-package door mounts) hands the dialog that step, so its
 * cases below mount the REAL wrapper: ticked creates the package and its app,
 * unticked the package alone, and a taken app name surfaces as above. The
 * last describe pins that every door mounts that wrapper.
 *
 * The REAL `PackageFormDialog`, `newAppStep`, metadata client and
 * `StudioDesignSurface` over a fetch stub that keeps the server's state:
 * packages, published apps and app drafts.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
// The surface's reach loads `@objectstack/lint` lazily; pay that load during
// collection, not inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
// It also reaches `import('@object-ui/plugin-detail')` (the command palette's lazy
// detail surfaces): paid here, at collection, never inside a test's clock.
import '@object-ui/plugin-detail';
// And `ToolBindingFields`' lazy `@objectstack/metadata-core` load: same reason.
import '@objectstack/metadata-core';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

let localeFixture: 'en-US' | 'zh-CN' = 'en-US';
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => localeFixture,
}));
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => ({}) };
});
vi.mock('sonner', () => ({
  toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('./AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('../../preview/DraftChangesPanel', () => ({ DraftChangesPanel: () => null }));

import { toast } from 'sonner';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// Pay the source's dynamic imports at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import { PackageFormDialog } from './PackageFormDialog';
import { CreatePackageDialog } from './PackagesPage';
import { useMetadataClient } from './useMetadata';
import { t, useMetadataLocale } from './i18n';
import { newAppStep } from '../studio-design/newAppDoor';
import { draftPublishDoor } from '../__tests__/draftPublishDoor-37440';
import { studioPackageOverviewPath } from '../studio-design/studioOverviewAddress';
import { StudioDesignSurface } from '../studio-design/StudioDesignSurface';
import { StudioPillarRedirect } from '../studio-design/StudioPillarRedirect';

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

interface Write {
  method: string;
  path: string;
  search: URLSearchParams;
  body: Record<string, unknown> | null;
}

const srv = {
  packages: [] as Array<Record<string, unknown>>,
  apps: [] as Array<Record<string, unknown>>,
  appDrafts: [] as Array<Record<string, unknown>>,
  /** What the app publish answers under `advisories` (objectstack#41094). */
  publishAdvisories: [] as Array<Record<string, unknown>>,
  /** What the app's draft write answers under `advisories` (objectstack#43060). */
  draftAdvisories: [] as Array<Record<string, unknown>>,
  /** The app publish is refused 422 (objectstack#43060). */
  refusePublish: false,
  writes: [] as Write[],
};

beforeEach(() => {
  localeFixture = 'en-US';
  srv.packages = [];
  srv.apps = [];
  srv.appDrafts = [];
  srv.publishAdvisories = [];
  srv.draftAdvisories = [];
  srv.refusePublish = false;
  srv.writes = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const path = url.pathname;
      const method = init?.method ?? 'GET';
      if (method !== 'GET') {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        srv.writes.push({ method, path, search: url.searchParams, body });
        if (method === 'POST' && path === '/api/v1/packages') {
          const manifest = body?.manifest as Record<string, unknown>;
          srv.packages.push({ manifest, writable: true });
          return json({ success: true, data: { manifest } }, 201);
        }
        const draft = path.match(/^\/api\/v1\/meta\/app\/([^/]+)$/);
        if (method === 'PUT' && draft) {
          srv.appDrafts.push({ ...body, name: draft[1], type: 'app' });
          return json({
            success: true,
            version: 'v1',
            ...(srv.draftAdvisories.length > 0 ? { advisories: srv.draftAdvisories } : {}),
          });
        }
        const publish = path.match(/^\/api\/v1\/meta\/app\/([^/]+)\/publish$/);
        if (method === 'POST' && publish) {
          if (srv.refusePublish) {
            return json({ success: false, error: { code: 'INVALID_METADATA', message: 'The app is refused.' } }, 422);
          }
          const row = srv.appDrafts.find((d) => d.name === publish[1]);
          srv.appDrafts = srv.appDrafts.filter((d) => d !== row);
          if (row) srv.apps.push(row);
          return json({
            success: true,
            version: 'v2',
            ...(srv.publishAdvisories.length > 0 ? { advisories: srv.publishAdvisories } : {}),
          });
        }
        return json({ success: true });
      }
      if (path === '/api/v1/packages/summary') return json({ success: true, data: srv.packages });
      if (path === '/api/v1/meta/_drafts') {
        return json({ drafts: url.searchParams.get('type') === 'app' ? srv.appDrafts : [] });
      }
      if (path === '/api/v1/meta/app') return json(srv.apps);
      if (path.endsWith('/layers')) return json({ code: null, overlay: null, overlayScope: null, effective: null });
      if (/^\/api\/v1\/meta\/[^/]+\/[^/]+$/.test(path)) return json({}, 404);
      return json([]);
    }) as unknown as typeof fetch,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.warning).mockClear();
});

function RunningApp() {
  const location = useLocation();
  return <p data-testid="running-app">{location.pathname}</p>;
}

/** The dialog as a host mounts the door: create mode, the app step, and Studio on the new package after save. */
function NewAppHost() {
  const navigate = useNavigate();
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const step = React.useMemo(() => newAppStep(client, locale), [client, locale]);
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" data-testid="open-new-app" onClick={() => setOpen(true)}>
        new app
      </button>
      <PackageFormDialog
        mode="create"
        open={open}
        onOpenChange={setOpen}
        newApp={step}
        onSaved={(r) => navigate(studioPackageOverviewPath(r.id))}
      />
    </>
  );
}

function renderDoor() {
  return render(
    <MemoryRouter initialEntries={['/host']}>
      <Routes>
        <Route path="/host" element={<NewAppHost />} />
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
        <Route path="/apps/*" element={<RunningApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function openNewAppDialog(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByTestId('open-new-app'));
  return screen.findByRole('dialog');
}

const nameInput = (dialog: HTMLElement) =>
  within(dialog).getByLabelText(t('engine.packages.create.name', localeFixture), { exact: false }) as HTMLInputElement;

const describeWrite = (w: Write) => `${w.method} ${w.path}`;

describe('PackageFormDialog with a new-app step: offered as 「同时创建应用」, ticked (objectstack#37134)', () => {
  it('the create-package dialog, with 「同时创建应用」 ticked under the name', async () => {
    localeFixture = 'zh-CN';
    renderDoor();
    const dialog = await openNewAppDialog();
    expect(within(dialog).getByRole('heading', { name: '新建软件包' })).toBeInTheDocument();
    const box = within(dialog).getByRole('checkbox', { name: '同时创建应用' });
    expect(box).toHaveAttribute('data-state', 'checked');
    fireEvent.change(nameInput(dialog), { target: { value: 'Visits' } });
    expect(within(dialog).getByTestId('package-form-submit')).toHaveTextContent('创建软件包');
  });

  it('CONTROL: without a step the dialog offers no app', async () => {
    render(<PackageFormDialog mode="create" open onOpenChange={() => {}} />);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByTestId('package-form-also-app')).toBeNull();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
  });
});

describe('PackageFormDialog with a new-app step: one confirm creates the package and its app, and the app opens (objectstack#36748)', () => {
  it('package, app draft, app publish — then the way back names the app and opens it', async () => {
    renderDoor();
    const dialog = await openNewAppDialog();
    fireEvent.change(nameInput(dialog), { target: { value: 'Visits' } });
    await waitFor(() => expect(within(dialog).getByTestId('package-form-submit')).toBeEnabled());
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));

    await waitFor(() => expect(srv.writes).toHaveLength(3), { timeout: 8000 });
    const [pkg, draft, publish] = srv.writes;
    const manifest = pkg.body?.manifest as Record<string, unknown>;
    const packageId = String(manifest.id);
    const namespace = String(manifest.namespace);
    expect(srv.writes.map(describeWrite)).toEqual([
      'POST /api/v1/packages',
      `PUT /api/v1/meta/app/${namespace}`,
      `POST /api/v1/meta/app/${namespace}/publish`,
    ]);
    // The app is the new package's, labelled with its name, written under the
    // first-write pin, and that one item is published at its package.
    expect(draft.search.get('package')).toBe(packageId);
    expect(draft.search.get('mode')).toBe('draft');
    expect(draft.body?.label).toBe('Visits');
    expect(publish.search.get('package')).toBe(packageId);
    // The package dialog's own voice (objectstack#37134): the package and its app.
    expect(toast.success).toHaveBeenCalledWith('Created package “Visits” and its app.');
    expect(toast.error).not.toHaveBeenCalled();

    // The author lands in the new package's Studio; the way back names the app
    // (objectstack#37456: the package row's first control, beside the switcher).
    const row = await screen.findByTestId('studio-package-row', undefined, { timeout: 8000 });
    await waitFor(
      () => expect(within(row).getByTestId('studio-package-back')).toHaveAccessibleName('Leave App Studio and go back to Visits'),
      { timeout: 8000 },
    );
    expect(within(row).getByTestId('studio-pkg-switcher-name')).toHaveTextContent('Visits');
    expect(screen.getByTestId('studio-brand-name')).toHaveTextContent(/^App Studio$/);
    // The app is live: no Create app is offered, and the way back opens it.
    expect(screen.queryByRole('button', { name: /Create app/ })).toBeNull();
    fireEvent.click(within(row).getByTestId('studio-package-back'));
    expect(await screen.findByTestId('running-app')).toHaveTextContent(`/apps/${packageId}`);
  });

  it('an app name already taken refuses the confirm and writes nothing', async () => {
    renderDoor();
    const dialog = await openNewAppDialog();
    fireEvent.change(nameInput(dialog), { target: { value: 'Visits' } });
    await waitFor(() => expect(within(dialog).getByTestId('package-form-submit')).toBeEnabled());
    const namespace = (within(dialog).getByTestId('package-form-derived-summary').textContent ?? '').match(
      /will start with (\w+?)_\./,
    )?.[1];
    expect(namespace, 'the derived namespace is read off the dialog').toBeTruthy();
    // Both names the door would try are held by another package's apps.
    srv.apps = [
      { name: namespace, label: 'Other visits' },
      { name: `${namespace}_app`, label: 'Other visits app' },
    ];
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));
    expect(await within(dialog).findByText(/already uses the identifier/)).toHaveTextContent('Other visits');
    expect(srv.writes).toEqual([]);
  });
});

/** A runtime authoring finding as the publish door answers it under `advisories`. */
function finding(rule: string, message: string): Record<string, unknown> {
  return { rule, severity: 'warning', path: 'navigation', where: `app "${rule}"`, message, hint: 'Add an entry.' };
}

/** Create a package named Visits with 「同时创建应用」 ticked; resolves once the app is published. */
async function createWithApp(): Promise<void> {
  renderDoor();
  const dialog = await openNewAppDialog();
  fireEvent.change(nameInput(dialog), { target: { value: 'Visits' } });
  await waitFor(() => expect(within(dialog).getByTestId('package-form-submit')).toBeEnabled());
  fireEvent.click(within(dialog).getByTestId('package-form-submit'));
  await waitFor(() => expect(toast.success).toHaveBeenCalled(), { timeout: 8000 });
}

describe('PackageFormDialog with a new-app step: the app it just created is not reported empty (objectstack#41094)', () => {
  it('the publish answers app-navigation-empty: only the success toast shows', async () => {
    srv.publishAdvisories = [finding('app-navigation-empty', 'app has no navigation entry')];
    await createWithApp();
    expect(toast.success).toHaveBeenCalledWith('Created package “Visits” and its app.');
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('CONTROL: any other finding on that publish is still toasted, without the expected one', async () => {
    srv.publishAdvisories = [
      finding('app-navigation-empty', 'app has no navigation entry'),
      finding('some-other-rule', 'something else to say'),
    ];
    await createWithApp();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    const [, options] = vi.mocked(toast.warning).mock.calls[0];
    expect(options?.description).toContain('[some-other-rule]');
    expect(options?.description).not.toContain('app-navigation-empty');
  });
});

describe('PackageFormDialog with a new-app step: a finding on the app draft waits for its publish (objectstack#43060)', () => {
  it('publish refused: the refusal is shown, and no "Saved" toast', async () => {
    srv.draftAdvisories = [finding('some-other-rule', 'something to say')];
    srv.refusePublish = true;
    renderDoor();
    const dialog = await openNewAppDialog();
    fireEvent.change(nameInput(dialog), { target: { value: 'Visits' } });
    await waitFor(() => expect(within(dialog).getByTestId('package-form-submit')).toBeEnabled());
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));
    await waitFor(() => expect(srv.writes.map((w) => w.method)).toEqual(['POST', 'PUT', 'POST', 'DELETE']), { timeout: 8000 });
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(vi.mocked(toast.error).mock.calls[0])).toContain('The app is refused.');
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('publish landed: a finding both writes carry is told once, as "Published"', async () => {
    srv.draftAdvisories = [finding('some-other-rule', 'something to say')];
    srv.publishAdvisories = srv.draftAdvisories;
    await createWithApp();
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(vi.mocked(toast.warning).mock.calls.map(([title]) => title)).toEqual([expect.stringMatching(/^Published/)]);
  });
});

// ---------------------------------------------------------------------------
// objectstack#37134 — the create-package dialog every door mounts
// (`CreatePackageDialog`) offers 「同时创建应用」, ticked by default.
// ---------------------------------------------------------------------------

/** `CreatePackageDialog` as Setup → Packages mounts it: Studio on the new package's 概览 Overview after create (objectstack#38392). */
function CreatePackageHost() {
  const navigate = useNavigate();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" data-testid="open-new-app" onClick={() => setOpen(true)}>
        new package
      </button>
      <CreatePackageDialog open={open} onOpenChange={setOpen} onCreated={(id) => navigate(studioPackageOverviewPath(id))} />
    </>
  );
}

function renderCreatePackage() {
  return render(
    <MemoryRouter initialEntries={['/host']}>
      <Routes>
        <Route path="/host" element={<CreatePackageHost />} />
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
        <Route path="/apps/*" element={<RunningApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

const alsoAppBox = (dialog: HTMLElement) =>
  within(dialog).getByRole('checkbox', { name: t('engine.packages.create.alsoApp', localeFixture) });

async function nameAndWait(dialog: HTMLElement, name: string) {
  fireEvent.change(nameInput(dialog), { target: { value: name } });
  await waitFor(() => expect(within(dialog).getByTestId('package-form-submit')).toBeEnabled());
}

describe('CreatePackageDialog: 「同时创建应用」 is offered, ticked by default (objectstack#37134)', () => {
  it.each(['en-US', 'zh-CN'] as const)('%s: the box is there and ticked on every opening', async (locale) => {
    localeFixture = locale;
    renderCreatePackage();
    let dialog = await openNewAppDialog();
    const label = locale === 'zh-CN' ? '同时创建应用' : 'Also create an app';
    expect(within(dialog).getByRole('checkbox', { name: label })).toHaveAttribute('data-state', 'checked');
    // Unticked, closed and opened again: ticked again.
    fireEvent.click(within(dialog).getByRole('checkbox', { name: label }));
    expect(within(dialog).getByRole('checkbox', { name: label })).toHaveAttribute('data-state', 'unchecked');
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.cancel', locale) }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    dialog = await openNewAppDialog();
    expect(within(dialog).getByRole('checkbox', { name: label })).toHaveAttribute('data-state', 'checked');
  });
});

describe('CreatePackageDialog: ticked creates the package and its app; unticked only the package (objectstack#37134)', () => {
  it('ticked: package, app draft, app publish — then Studio’s way back names the app', async () => {
    renderCreatePackage();
    const dialog = await openNewAppDialog();
    await nameAndWait(dialog, 'Visits');
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));

    await waitFor(() => expect(srv.writes).toHaveLength(3), { timeout: 8000 });
    const manifest = srv.writes[0].body?.manifest as Record<string, unknown>;
    const packageId = String(manifest.id);
    const namespace = String(manifest.namespace);
    expect(srv.writes.map(describeWrite)).toEqual([
      'POST /api/v1/packages',
      `PUT /api/v1/meta/app/${namespace}`,
      `POST /api/v1/meta/app/${namespace}/publish`,
    ]);
    expect(srv.writes[1].search.get('package')).toBe(packageId);
    expect(srv.apps.map((a) => a.name)).toEqual([namespace]);
    expect(toast.success).toHaveBeenCalledWith('Created package “Visits” and its app.');
    expect(toast.error).not.toHaveBeenCalled();

    // Where the wrapper lands does not change (Studio on the new package),
    // and with an app the way back names it (objectstack#37456).
    const row = await screen.findByTestId('studio-package-row', undefined, { timeout: 8000 });
    await waitFor(
      () => expect(within(row).getByTestId('studio-package-back')).toHaveAccessibleName('Leave App Studio and go back to Visits'),
      { timeout: 8000 },
    );
    expect(within(row).getByTestId('studio-pkg-switcher-name')).toHaveTextContent('Visits');
    expect(screen.getByTestId('studio-brand-name')).toHaveTextContent(/^App Studio$/);
  });

  it('unticked: only the package is created, as before', async () => {
    renderCreatePackage();
    const dialog = await openNewAppDialog();
    await nameAndWait(dialog, 'Shared parts');
    fireEvent.click(alsoAppBox(dialog));
    expect(alsoAppBox(dialog)).toHaveAttribute('data-state', 'unchecked');
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Created package “Shared parts”.'));
    expect(srv.writes.map(describeWrite)).toEqual(['POST /api/v1/packages']);
    expect(srv.apps).toEqual([]);
    expect(srv.appDrafts).toEqual([]);
    // The same landing: Studio on the new package, which has no app to name.
    const row = await screen.findByTestId('studio-package-row', undefined, { timeout: 8000 });
    const packageId = String((srv.writes[0].body?.manifest as Record<string, unknown>).id);
    await waitFor(() => expect(within(row).getByTestId('studio-pkg-switcher-name')).toHaveTextContent('Shared parts'), { timeout: 8000 });
    expect(within(row).getByTestId('studio-package-back')).toHaveAccessibleName('Leave App Studio and go back to your apps');
    expect(packageId).toMatch(/shared-parts$/);
  });

  it('ticked, an app name already taken refuses the confirm and writes nothing; unticked, the package goes through', async () => {
    renderCreatePackage();
    const dialog = await openNewAppDialog();
    await nameAndWait(dialog, 'Visits');
    const namespace = (within(dialog).getByTestId('package-form-derived-summary').textContent ?? '').match(
      /will start with (\w+?)_\./,
    )?.[1];
    expect(namespace, 'the derived namespace is read off the dialog').toBeTruthy();
    srv.apps = [
      { name: namespace, label: 'Other visits' },
      { name: `${namespace}_app`, label: 'Other visits app' },
    ];
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));
    expect(await within(dialog).findByTestId('package-form-error')).toHaveTextContent(
      `The app “Other visits” already uses the identifier “${namespace}”.`,
    );
    expect(srv.writes).toEqual([]);
    // The namespace it names sits behind Advanced, which opened.
    expect(within(dialog).getByTestId('package-form-advanced-toggle')).toHaveAttribute('data-state', 'open');

    // The author may keep the package and drop the app instead.
    fireEvent.click(alsoAppBox(dialog));
    expect(within(dialog).queryByTestId('package-form-error')).toBeNull();
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));
    await waitFor(() => expect(srv.writes.map(describeWrite)).toEqual(['POST /api/v1/packages']));
  });
});

// ---------------------------------------------------------------------------
// objectstack#37134 — every create-package door mounts `CreatePackageDialog`,
// so every one of them offers the box. Read off the source: a create-mode
// `PackageFormDialog` mounted anywhere else, or a door that stops mounting
// the wrapper, reds here.
// ---------------------------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '../..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const entryFile = join(dir, entry);
    if (statSync(entryFile).isDirectory()) return sourceFiles(entryFile);
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [entryFile] : [];
  });
}

/** Every JSX mount of `component` in app-shell's source, as `file: <opening tag>`. */
function mounts(component: string): string[] {
  const tag = new RegExp(`<${component}\\b[^>]*>`, 'g');
  return sourceFiles(SRC).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(tag)].map((m) => `${relative(SRC, file)}: ${m[0].replace(/\s+/g, ' ')}`),
  );
}

describe('every create-package door offers 「同时创建应用」 (objectstack#37134)', () => {
  // The resource list's door moved into the create ask's "New package…"
  // (objectstack#38149), which the list, the editor and the app creates mount.
  // The console's in-place host (Home, 「Add app」 and `/ai`) mounts the
  // name-only 「新建空白应用」 dialog instead (ruling record 7902262538), not
  // the package form.
  it('Setup → Packages (its button and the `?new=package` door), the create ask (objectstack#38149), the New datasource form (objectstack#43582) and Studio’s package switcher (objectstack#37456) mount CreatePackageDialog', () => {
    const doors = mounts('CreatePackageDialog').map((m) => m.split(':')[0]);
    expect(doors.sort()).toEqual([
      'views/metadata-admin/PackageCreateAsk.tsx',
      'views/metadata-admin/PackagesPage.tsx',
      'views/metadata-admin/datasource/DatasourceResourcePage.tsx',
      'views/studio-design/StudioPackageSwitcher.tsx',
    ]);
  });

  it('no create-mode PackageFormDialog is mounted outside CreatePackageDialog, and that one passes the step', () => {
    const creates = mounts('PackageFormDialog').filter((m) => !/mode="(edit|view)"/.test(m));
    expect(creates).toHaveLength(1);
    expect(creates[0]).toMatch(/^views\/metadata-admin\/PackagesPage\.tsx: <PackageFormDialog mode="create"/);
    const wrapper = readFileSync(join(SRC, 'views/metadata-admin/PackagesPage.tsx'), 'utf8').match(
      /export function CreatePackageDialog\([\s\S]*?\n}\n/,
    )?.[0];
    expect(wrapper, 'CreatePackageDialog is read off PackagesPage.tsx').toBeTruthy();
    expect(wrapper).toMatch(/newApp=\{newApp\}/);
    expect(wrapper).toMatch(/newAppStep\(client, locale\)/);
  });
});

/**
 * objectstack#40125 — the step's app write states it is a create
 * (`createOnly: true`, beside the first-write pin), and the door's refusal of
 * a name the package already holds, published or as a draft, is thrown as
 * the translated taken-name sentence, with nothing published.
 */
describe('newAppStep: the app write is a create (objectstack#40125)', () => {
  function stubClient(save: (...args: unknown[]) => Promise<unknown>, held: Array<{ name: string; label?: string }> = []) {
    return {
      list: vi.fn(async () => held),
      listDrafts: vi.fn(async () => []),
      save: vi.fn(save),
      publish: vi.fn(async () => ({ success: true })),
      reset: vi.fn(async () => ({ success: true })),
    };
  }

  it('sends createOnly with the pin; a 409 METADATA_CONFLICT is the taken-name sentence and nothing is published', async () => {
    const client = stubClient(async () => {
      throw Object.assign(new Error('app/visits: this save is a create (createOnly), but the name is held'), {
        status: 409,
        code: 'METADATA_CONFLICT',
      });
    });
    const step = newAppStep(client as never, 'en-US');
    const refused = await step.create('com.acme.visits', 'visits', 'Visits').then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(client.save).toHaveBeenCalledWith(
      'app',
      'visits',
      expect.anything(),
      expect.objectContaining({ mode: 'draft', packageId: 'com.acme.visits', ifNoneMatch: '*', createOnly: true }),
    );
    // The holder (no list row here) has no label to show: the identifier is said once.
    expect(refused?.message).toBe(
      'This package already has an item of type Application with the identifier “visits”. Open it, or choose another identifier.',
    );
    expect(client.publish).not.toHaveBeenCalled();
  });

  it('the sentence names the label of the app that holds the name, read from that package', async () => {
    const client = stubClient(
      async () => {
        throw Object.assign(new Error('held'), { status: 409, code: 'METADATA_CONFLICT' });
      },
      [{ name: 'visits', label: 'Field Visits' }],
    );
    const refused = await newAppStep(client as never, 'en-US').create('com.acme.visits', 'visits', 'Visits').then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(client.list).toHaveBeenCalledWith('app', { packageId: 'com.acme.visits' });
    expect(refused?.message).toBe(
      'This package already has an item of type Application with the identifier “visits”: Field Visits. Open it, or choose another identifier.',
    );
  });

  it('CONTROL: any other refusal of the save is thrown as it came', async () => {
    const other = Object.assign(new Error('not writable (40125 control)'), { status: 422, code: 'WRITABLE_PACKAGE_REQUIRED' });
    const client = stubClient(async () => {
      throw other;
    });
    await expect(newAppStep(client as never, 'en-US').create('com.acme.visits', 'visits', 'Visits')).rejects.toBe(other);
  });
});

/**
 * objectstack#36963 — the step's publish is a create's (`publishCreated`,
 * `If-None-Match: *`) beside the objectstack#37440 draft pin: another writer
 * publishing the same name between the draft write and the publish refuses
 * the create, never replaced by the skeleton; the create's own draft is taken
 * back and the refusal says the name is taken. Over the stateful double of the
 * `/meta` doors, whose publish judges both pins as the real door does.
 */
describe('newAppStep: the publish is a create, If-None-Match: * (objectstack#36963)', () => {
  const PKG = 'com.acme.visits';
  function doorClient() {
    const door = draftPublishDoor();
    const rows = (body: unknown) => (body ? [body as Record<string, unknown>] : []);
    const client = {
      ...door.client,
      list: vi.fn(async (_type: string, scope: { packageId?: string } = {}) => rows(door.liveOf('app', 'visits', scope.packageId))),
      listDrafts: vi.fn(async (scope: { packageId?: string } = {}) => rows(door.draftOf('app', 'visits', scope.packageId))),
    };
    return { door, client };
  }
  const publishOf = (door: ReturnType<typeof draftPublishDoor>) => door.calls.find(([c]) => c === 'publish')?.[3];

  it('PIN: an app another writer publishes in the window refuses the create; theirs stays live, the draft is taken back, the name is said taken', async () => {
    const { door, client } = doorClient();
    const publish = client.publish;
    client.publish = async (type, name, options) => {
      door.seedLive('app', 'visits', PKG, { name: 'visits', label: 'Field Visits' });
      return publish(type, name, options);
    };
    const refused = await newAppStep(client as never, 'en-US').create(PKG, 'visits', 'Visits').then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(refused?.message).toBe(
      'This package already has an item of type Application with the identifier “visits”: Field Visits. Open it, or choose another identifier.',
    );
    expect(door.liveOf('app', 'visits', PKG)).toEqual({ name: 'visits', label: 'Field Visits' });
    expect(door.draftOf('app', 'visits', PKG)).toBeUndefined();
    const draftVersion = (publishOf(door) as { draftVersion?: string }).draftVersion;
    expect(draftVersion).toMatch(/^draft-/);
    expect(publishOf(door)).toEqual({ packageId: PKG, draftVersion, ifNoneMatch: '*' });
    expect(door.calls.find(([c]) => c === 'reset')?.[3]).toEqual({ state: 'draft', packageId: PKG, ifMatch: draftVersion });
  });

  it("the objectstack#37440 draft pin still holds: another writer's draft write in the window refuses the create and their draft is kept", async () => {
    const { door, client } = doorClient();
    const publish = client.publish;
    client.publish = async (type, name, options) => {
      door.interleave('app', 'visits', PKG, { name: 'visits', label: 'Their Visits' });
      return publish(type, name, options);
    };
    const refused = await newAppStep(client as never, 'en-US').create(PKG, 'visits', 'Visits').then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(refused?.message).toBe(
      'This package already has an item of type Application with the identifier “visits”: Their Visits. Open it, or choose another identifier.',
    );
    expect(door.liveOf('app', 'visits', PKG)).toBeUndefined();
    expect(door.draftOf('app', 'visits', PKG)).toEqual({ name: 'visits', label: 'Their Visits' });
  });

  it('CONTROL: with no write in the window, the create goes live under both pins', async () => {
    const { door, client } = doorClient();
    await newAppStep(client as never, 'en-US').create(PKG, 'visits', 'Visits');
    expect(door.liveOf('app', 'visits', PKG)).toMatchObject({ name: 'visits', label: 'Visits' });
    expect(publishOf(door)).toEqual({ packageId: PKG, draftVersion: expect.stringMatching(/^draft-/), ifNoneMatch: '*' });
  });

  it('CONTROL: a publish refused for another reason is thrown as it came', async () => {
    const { client } = doorClient();
    const other = Object.assign(new Error('a rule refused it (36963 control)'), { status: 422, code: 'VALIDATION_FAILED' });
    client.publish = async () => Promise.reject(other);
    await expect(newAppStep(client as never, 'en-US').create(PKG, 'visits', 'Visits')).rejects.toBe(other);
  });
});

/**
 * objectstack#41095 — the description the author types in the same confirm
 * carries to the app 「同时创建应用」 makes: Studio · 应用 used to list that app
 * with an empty description although the author had typed one.
 */
describe('PackageFormDialog with a new-app step: the package description carries to its app (objectstack#41095)', () => {
  const descriptionInput = (dialog: HTMLElement) =>
    within(dialog).getByLabelText(t('engine.packages.detail.description', localeFixture), { exact: false }) as
      | HTMLInputElement
      | HTMLTextAreaElement;

  it('PIN: the app draft carries the description typed for the package', async () => {
    renderDoor();
    const dialog = await openNewAppDialog();
    fireEvent.change(nameInput(dialog), { target: { value: 'Repairs' } });
    fireEvent.change(descriptionInput(dialog), { target: { value: 'Office equipment repair tracking' } });
    await waitFor(() => expect(within(dialog).getByTestId('package-form-submit')).toBeEnabled());
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));

    await waitFor(() => expect(srv.writes).toHaveLength(3), { timeout: 8000 });
    const [pkg, draft] = srv.writes;
    expect((pkg.body?.manifest as Record<string, unknown>).description).toBe('Office equipment repair tracking');
    expect(draft.body?.description).toBe('Office equipment repair tracking');
  });

  it('CONTROL: with no description typed, the app draft carries no description key', async () => {
    renderDoor();
    const dialog = await openNewAppDialog();
    fireEvent.change(nameInput(dialog), { target: { value: 'Repairs' } });
    await waitFor(() => expect(within(dialog).getByTestId('package-form-submit')).toBeEnabled());
    fireEvent.click(within(dialog).getByTestId('package-form-submit'));

    await waitFor(() => expect(srv.writes).toHaveLength(3), { timeout: 8000 });
    expect(srv.writes[1].body).not.toHaveProperty('description');
  });
});
