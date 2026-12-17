/**
 * objectstack#40029 batch 11 — `current_user.can(...)` / `hasCapability(...)`
 * bind through an adapter loaded with `import()`
 * (`@objectstack/formula/eval-permissions`), so the permission schema stays off
 * the console's first load. These pins hold what the shell does in the window
 * that opens (contract review 7793211281, M1 and S1):
 *
 *   - with the permissions answer LOADED and the adapter not yet landed, a
 *     render that reads the binding SUSPENDS: nothing is evaluated against an
 *     unbound scope, so nothing is withheld, opened or reported meanwhile;
 *   - it binds the parsed answer once the adapter lands;
 *   - with NO answer to bind (no provider, or not loaded) nothing waits: the
 *     binding is absent exactly as before this batch;
 *   - a failed load is kept as the failure (no timer drops it): an owed read
 *     throws it to the error boundary for as long as it stands, and the next
 *     `loadEvalPermissionsAdapter()` call loads again;
 *   - `EvalPermissionsAdapterGate`, which the console mounts directly under
 *     its `MePermissionsProvider`, holds its children behind the loading
 *     fallback until the adapter lands, shows a failed load with a retry that
 *     loads again, retries on mount a load that failed before it mounted, and
 *     holds nothing where there is no answer to bind.
 *
 * Each case runs on a fresh module graph (`vi.resetModules`), so the adapter is
 * never preloaded here.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, act } from '@testing-library/react';
import type { MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
// Paid at collection: each case below re-imports these on a fresh module graph.
import '@object-ui/permissions';
import '@objectstack/formula/eval-permissions';

afterEach(() => {
  cleanup();
  vi.doUnmock('@objectstack/formula/eval-permissions');
  vi.resetModules();
});

function payload(allowDelete: boolean): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: ['account_clerk'],
    objects: { account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete } },
    fields: {},
  };
}

/** A gate the test opens by hand, standing in for the chunk's network fetch. */
function heldBack() {
  let release: () => void = () => {};
  const landed = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { landed, release: () => release() };
}

class Boundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div>
          <output data-testid="error">{this.state.error.message}</output>
          <button type="button" onClick={() => this.setState({ error: null })}>
            retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** The loader's console reports of a failed adapter load. */
function adapterReports(error: { mock: { calls: unknown[][] } }): string[] {
  return error.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('permissions adapter'));
}

async function freshTree() {
  const { MePermissionsProvider } = await import('@object-ui/permissions');
  const { useExpressionPermissions } = await import('./ExpressionProvider');
  const loader = await import('./evalPermissionsLoader');
  let evaluated = 0;
  function Probe() {
    const permissions = useExpressionPermissions();
    evaluated += 1;
    return (
      <output data-testid="binding">
        {permissions === undefined ? 'absent' : `account.allowDelete=${String(permissions.account?.allowDelete)}`}
      </output>
    );
  }
  return { MePermissionsProvider, Probe, loader, evaluated: () => evaluated };
}

describe('the lazily loaded permissions adapter (objectstack#40029)', () => {
  it('holds a render that owes the binding until the adapter lands, then binds the parsed answer', async () => {
    const gate = heldBack();
    vi.doMock('@objectstack/formula/eval-permissions', async (importOriginal) => {
      await gate.landed;
      return importOriginal();
    });
    const { MePermissionsProvider, Probe, evaluated } = await freshTree();
    render(
      <MePermissionsProvider initialPermissions={payload(false)}>
        <React.Suspense fallback={<output data-testid="held">held</output>}>
          <Probe />
        </React.Suspense>
      </MePermissionsProvider>,
    );
    // The answer is loaded; the adapter is not. Held: the probe never ran.
    expect(screen.getByTestId('held')).toBeInTheDocument();
    expect(screen.queryByTestId('binding')).toBeNull();
    expect(evaluated()).toBe(0);

    await act(async () => {
      gate.release();
    });
    await waitFor(() => expect(screen.getByTestId('binding')).toHaveTextContent('account.allowDelete=false'));
  });

  it('waits for nothing where there is no answer to bind: the binding is absent, as before', async () => {
    const gate = heldBack();
    vi.doMock('@objectstack/formula/eval-permissions', async (importOriginal) => {
      await gate.landed;
      return importOriginal();
    });
    const { Probe } = await freshTree();
    render(
      <React.Suspense fallback={<output data-testid="held">held</output>}>
        <Probe />
      </React.Suspense>,
    );
    expect(screen.getByTestId('binding')).toHaveTextContent('absent');
    gate.release();
  });

  it('a failed load is thrown to the error boundary for as long as it stands, and the next load call loads again', async () => {
    let attempts = 0;
    vi.doMock('@objectstack/formula/eval-permissions', async (importOriginal) => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk load failed');
      return importOriginal();
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { MePermissionsProvider, Probe, loader } = await freshTree();
      render(
        <MePermissionsProvider initialPermissions={payload(true)}>
          <Boundary>
            <React.Suspense fallback={<output data-testid="held">held</output>}>
              <Probe />
            </React.Suspense>
          </Boundary>
        </MePermissionsProvider>,
      );
      // vitest wraps a throwing mock factory's error in its own message, so the
      // boundary is asserted by its presence; the binding never rendered.
      await waitFor(() => expect(screen.getByTestId('error')).toBeInTheDocument());
      expect(screen.queryByTestId('binding')).toBeNull();
      expect(adapterReports(error)).toHaveLength(1);
      expect(adapterReports(error)[0]).toContain('cannot be bound');

      // No timer drops the failure: a re-render alone, however late, meets it
      // again and starts no second load.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      await act(async () => {
        screen.getByRole('button', { name: 'retry' }).click();
      });
      expect(screen.getByTestId('error')).toBeInTheDocument();
      expect(loader.evalPermissionsAdapterFailure()).toBeInstanceOf(Error);
      expect(loader.loadedEvalPermissionsAdapter()).toBeNull();

      // The next load call drops it and loads again. (Loads are read off the
      // loader, not counted in the mock factory: vitest does not call a
      // factory that threw a second time.)
      await act(async () => {
        await loader.loadEvalPermissionsAdapter();
      });
      expect(loader.evalPermissionsAdapterFailure()).toBeNull();
      expect(loader.loadedEvalPermissionsAdapter()).not.toBeNull();
      await act(async () => {
        screen.getByRole('button', { name: 'retry' }).click();
      });
      await waitFor(() => expect(screen.getByTestId('binding')).toHaveTextContent('account.allowDelete=true'));
    } finally {
      error.mockRestore();
    }
  });
});

describe('EvalPermissionsAdapterGate, the hold the console mounts under its permissions provider (objectstack#40029)', () => {
  async function freshGate() {
    const tree = await freshTree();
    const { EvalPermissionsAdapterGate } = await import('./ExpressionProvider');
    const gated = (children: React.ReactNode) => (
      <EvalPermissionsAdapterGate
        loadingFallback={<output data-testid="held">held</output>}
        errorFallback={(err, retry) => (
          <div>
            <output data-testid="error">{err.message}</output>
            <button type="button" onClick={retry}>
              retry
            </button>
          </div>
        )}
      >
        {children}
      </EvalPermissionsAdapterGate>
    );
    return { ...tree, gated };
  }

  it('holds its children behind the loading fallback until the adapter lands; they never render unbound', async () => {
    const gate = heldBack();
    vi.doMock('@objectstack/formula/eval-permissions', async (importOriginal) => {
      await gate.landed;
      return importOriginal();
    });
    const { MePermissionsProvider, Probe, evaluated, gated } = await freshGate();
    // No <Suspense> and no error boundary anywhere: the gate needs neither.
    render(<MePermissionsProvider initialPermissions={payload(false)}>{gated(<Probe />)}</MePermissionsProvider>);
    expect(screen.getByTestId('held')).toBeInTheDocument();
    expect(evaluated()).toBe(0);

    await act(async () => {
      gate.release();
    });
    await waitFor(() => expect(screen.getByTestId('binding')).toHaveTextContent('account.allowDelete=false'));
    expect(screen.queryByTestId('held')).toBeNull();
  });

  it('shows a failed load with a retry, and the retry loads it again', async () => {
    let attempts = 0;
    vi.doMock('@objectstack/formula/eval-permissions', async (importOriginal) => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk load failed');
      return importOriginal();
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { MePermissionsProvider, Probe, evaluated, loader, gated } = await freshGate();
      render(<MePermissionsProvider initialPermissions={payload(true)}>{gated(<Probe />)}</MePermissionsProvider>);
      await waitFor(() => expect(screen.getByTestId('error')).toBeInTheDocument());
      expect(evaluated()).toBe(0);
      expect(adapterReports(error)).toHaveLength(1);
      // It stays the error until someone retries.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(screen.getByTestId('error')).toBeInTheDocument();
      expect(loader.loadedEvalPermissionsAdapter()).toBeNull();

      await act(async () => {
        screen.getByRole('button', { name: 'retry' }).click();
      });
      await waitFor(() => expect(screen.getByTestId('binding')).toHaveTextContent('account.allowDelete=true'));
    } finally {
      error.mockRestore();
    }
  });

  it('retries, on mount, a load that failed before anything needed it (the boot call)', async () => {
    let attempts = 0;
    vi.doMock('@objectstack/formula/eval-permissions', async (importOriginal) => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk load failed');
      return importOriginal();
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { MePermissionsProvider, Probe, loader, gated } = await freshGate();
      expect(await loader.loadEvalPermissionsAdapter()).toBeNull();
      expect(loader.evalPermissionsAdapterFailure()).toBeInstanceOf(Error);

      render(<MePermissionsProvider initialPermissions={payload(true)}>{gated(<Probe />)}</MePermissionsProvider>);
      await waitFor(() => expect(screen.getByTestId('binding')).toHaveTextContent('account.allowDelete=true'));
    } finally {
      error.mockRestore();
    }
  });

  it('holds nothing where there is no answer to bind', async () => {
    const gate = heldBack();
    vi.doMock('@objectstack/formula/eval-permissions', async (importOriginal) => {
      await gate.landed;
      return importOriginal();
    });
    const { Probe, gated } = await freshGate();
    render(gated(<Probe />));
    expect(screen.getByTestId('binding')).toHaveTextContent('absent');
    gate.release();
  });
});
