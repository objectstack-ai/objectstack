// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The 「新建空白应用」 doors outside Setup and Studio (Home, 「Add app」,
 * `/ai`) open the name-only dialog over the page the person is on, for every
 * viewer they are offered to (ruling record 7902262538, option A), and a
 * created app opens. Real subjects: the host, `useNewPackageDoor`,
 * `useAddAppEntries` and `addAppEntryClick`; the capability answer is stubbed
 * and the dialog is replaced by a marker, since the dialog has its own suite
 * (`NewBlankAppDialog.test.tsx`). Home's chip and the `/ai` screen read the
 * same opener; their own suites pin that they call it.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, Link, MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';

let holds = true;
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ hasCapabilities: () => holds }),
}));
vi.mock('../../runtime-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isAiStudioEnabled: () => true,
  isMarketplaceEnabled: () => false,
}));
vi.mock('../NewBlankAppDialog.js', () => ({
  NewBlankAppDialog: ({
    open,
    onCreated,
  }: {
    open: boolean;
    onCreated: (created: { packageId: string; app: string | null }) => Promise<void>;
  }) =>
    open ? (
      <div data-testid="new-blank-app-dialog">
        <button
          type="button"
          data-testid="fake-create"
          onClick={() => void onCreated({ packageId: 'com.acme.field-service', app: 'field_service' })}
        />
        <button
          type="button"
          data-testid="fake-create-app-refused"
          onClick={() => void onCreated({ packageId: 'com.acme.field-service', app: null })}
        />
      </div>
    ) : null,
}));

// Pay the source's dynamic imports at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { NewPackageDialogHost } from '../NewPackageDialogHost';
import { addAppEntryClick, useAddAppEntries } from '../useAddAppEntries';
import { ConsoleBootShell } from '../../console/ConsoleBootShell';

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{loc.pathname + loc.search}</span>;
}

/** 「Add app」's 「New blank app」, drawn as the menus draw it. */
function Door() {
  const entry = useAddAppEntries().find((e) => e.key === 'new-in-studio')!;
  return (
    <Link to={entry.to} onClick={addAppEntryClick(entry)} data-testid="door">
      {entry.label}
    </Link>
  );
}

function renderAt(withHost: boolean) {
  const page = (
    <>
      <Door />
      <Where />
    </>
  );
  return render(
    <MemoryRouter initialEntries={['/home']}>
      <Routes>
        <Route path="*" element={withHost ? <NewPackageDialogHost>{page}</NewPackageDialogHost> : page} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  holds = true;
});

describe('「新建空白应用」 opens the name-only dialog in place (ruling record 7902262538)', () => {
  it.each([
    ['a holder of the Setup → Packages pair', true],
    ['a viewer without it: no split on any permission', false],
  ])('%s gets the dialog over the current page', async (_case, held) => {
    holds = held;
    renderAt(true);
    fireEvent.click(screen.getByTestId('door'));
    expect(await screen.findByTestId('new-blank-app-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/home');
  });

  it('a created app opens, and the dialog closes', async () => {
    renderAt(true);
    fireEvent.click(screen.getByTestId('door'));
    fireEvent.click(await screen.findByTestId('fake-create'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/apps/field_service'));
    await waitFor(() => expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull());
  });

  it('a package whose app was refused lands on its Studio Overview', async () => {
    renderAt(true);
    fireEvent.click(screen.getByTestId('door'));
    fireEvent.click(await screen.findByTestId('fake-create-app-refused'));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('com.acme.field-service'));
    expect(screen.getByTestId('where').textContent).not.toContain('/apps/');
  });

  it('CONTROL: without the host the door still follows its link', () => {
    renderAt(false);
    fireEvent.click(screen.getByTestId('door'));
    expect(screen.getByTestId('where')).toHaveTextContent('new=package');
    expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull();
  });
});

/**
 * objectstack#44777: between Create and the new app, the route draws the
 * chrome's empty frame for as long as the server takes to answer the app list.
 * The dialog was already closed by then, so nothing on screen said the app was
 * on its way.
 */
describe('the dialog stays on screen until the new app has drawn (objectstack#44777)', () => {
  /** The app route: one gate's frame, then the next gate's, then the app. */
  function renderApp() {
    const router: { navigate?: NavigateFunction } = {};
    function Navigator() {
      const navigate = useNavigate();
      React.useEffect(() => {
        router.navigate = navigate;
      }, [navigate]);
      return null;
    }
    function AppRoute() {
      const [step, setStep] = React.useState(0);
      React.useEffect(() => {
        const next = () => setStep((n) => n + 1);
        window.addEventListener('test:next-gate', next);
        return () => window.removeEventListener('test:next-gate', next);
      }, []);
      if (step === 0) return <ConsoleBootShell key="app-list" />;
      if (step === 1) return <ConsoleBootShell key="permissions" />;
      return <main data-testid="the-app" />;
    }
    render(
      <MemoryRouter initialEntries={['/home']}>
        <NewPackageDialogHost>
          <Where />
          <Navigator />
          <Routes>
            <Route path="/home" element={<Door />} />
            <Route path="/reports" element={<main data-testid="another-page" />} />
            <Route path="/apps/*" element={<AppRoute />} />
          </Routes>
        </NewPackageDialogHost>
      </MemoryRouter>,
    );
    return {
      advance: () => act(async () => void window.dispatchEvent(new Event('test:next-gate'))),
      go: (to: string | number, options?: { replace?: boolean }) =>
        act(async () => void (typeof to === 'number' ? router.navigate!(to) : router.navigate!(to, options))),
    };
  }

  /** Create pressed, the new app's route current, its empty frame drawn. */
  async function createAndWaitOnTheFrame() {
    const app = renderApp();
    fireEvent.click(screen.getByTestId('door'));
    await act(async () => fireEvent.click(await screen.findByTestId('fake-create')));
    expect(document.querySelector('[data-boot-shell]')).not.toBeNull();
    expect(screen.getByTestId('new-blank-app-dialog')).toBeInTheDocument();
    return app;
  }

  it('no moment between Create and the app has the empty frame without the dialog over it', async () => {
    const { advance } = renderApp();
    fireEvent.click(screen.getByTestId('door'));
    await act(async () => fireEvent.click(await screen.findByTestId('fake-create')));

    expect(screen.getByTestId('where')).toHaveTextContent('/apps/field_service');
    expect(document.querySelector('[data-boot-shell]')).not.toBeNull();
    expect(screen.getByTestId('new-blank-app-dialog')).toBeInTheDocument();

    // The next gate's frame takes over in one commit: still waiting.
    await advance();
    expect(document.querySelector('[data-boot-shell]')).not.toBeNull();
    expect(screen.getByTestId('new-blank-app-dialog')).toBeInTheDocument();

    await advance();
    expect(screen.getByTestId('the-app')).toBeInTheDocument();
    expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull();
  });

  it('Back during the wait closes the dialog, and Forward does not bring it back', async () => {
    const { go } = await createAndWaitOnTheFrame();
    await go(-1);
    expect(screen.getByTestId('where')).toHaveTextContent('/home');
    expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull();
    await go(1);
    expect(screen.getByTestId('where')).toHaveTextContent('/apps/field_service');
    expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull();
  });

  it('another page opened during the wait closes the dialog, even one with a frame of its own', async () => {
    const { go } = await createAndWaitOnTheFrame();
    await go('/apps/another_app');
    expect(document.querySelector('[data-boot-shell]')).not.toBeNull();
    expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull();
  });

  it('a page outside the apps closes the dialog too', async () => {
    const { go } = await createAndWaitOnTheFrame();
    await go('/reports');
    expect(screen.getByTestId('another-page')).toBeInTheDocument();
    expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull();
  });

  it.each(['/apps/field_service/view/start', '/apps/com.acme.field-service'])(
    "the console's own move inside the new app, to %s, keeps the dialog over the frame",
    async (to) => {
      const { go, advance } = await createAndWaitOnTheFrame();
      await go(to, { replace: true });
      expect(document.querySelector('[data-boot-shell]')).not.toBeNull();
      expect(screen.getByTestId('new-blank-app-dialog')).toBeInTheDocument();
      await advance();
      await advance();
      expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull();
    },
  );

  it('Back before the navigation has committed closes the dialog', async () => {
    window.history.pushState(null, '', '/home');
    const NeverLoaded = React.lazy(() => new Promise<{ default: React.ComponentType }>(() => {}));
    render(
      <BrowserRouter>
        <NewPackageDialogHost>
          <Where />
          <React.Suspense fallback={null}>
            <Routes>
              <Route path="/home" element={<Door />} />
              <Route path="/apps/*" element={<NeverLoaded />} />
            </Routes>
          </React.Suspense>
        </NewPackageDialogHost>
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByTestId('door'));
    await act(async () => fireEvent.click(await screen.findByTestId('fake-create')));
    // The address has moved, the router's location has not.
    expect(window.location.pathname).toBe('/apps/field_service');
    expect(screen.getByTestId('where')).toHaveTextContent('/home');
    expect(screen.getByTestId('new-blank-app-dialog')).toBeInTheDocument();

    await act(async () => window.history.back());
    await waitFor(() => expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull());
    expect(window.location.pathname).toBe('/home');
  });
});
