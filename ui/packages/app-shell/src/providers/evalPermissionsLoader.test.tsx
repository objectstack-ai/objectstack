/**
 * objectstack#40029 — `current_user.can(...)` is bound through an adapter
 * loaded with `import()` (`@objectstack/formula/eval-permissions`), so the
 * permission schema stays off the console's first load. These pins hold the
 * window that opens: before the adapter lands the binding is ABSENT (the same
 * state as "the permissions answer has not loaded", never an empty map), it
 * binds on its own once the adapter lands, and a failed load leaves it absent
 * and says so once.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { useExpressionPermissions } from './ExpressionProvider';

const gate = vi.hoisted(() => {
  let release: () => void = () => {};
  const landed = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { landed, release: () => release() };
});

// Holds the adapter's module back until the test releases it, so the window
// between "permissions answered" and "adapter loaded" can be observed.
vi.mock('@objectstack/formula/eval-permissions', async (importOriginal) => {
  await gate.landed;
  return importOriginal();
});

afterEach(cleanup);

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

function Probe() {
  const permissions = useExpressionPermissions();
  return (
    <output data-testid="binding">
      {permissions === undefined ? 'absent' : `account.allowDelete=${String(permissions.account?.allowDelete)}`}
    </output>
  );
}

describe('the lazily loaded permissions adapter (objectstack#40029)', () => {
  it('leaves the binding absent until the adapter lands, then binds the parsed answer', async () => {
    render(
      <MePermissionsProvider initialPermissions={payload(false)}>
        <Probe />
      </MePermissionsProvider>,
    );
    // The answer is loaded; the adapter is not. Absent, NOT an empty map.
    expect(screen.getByTestId('binding')).toHaveTextContent('absent');

    gate.release();
    await waitFor(() => expect(screen.getByTestId('binding')).toHaveTextContent('account.allowDelete=false'));
  });

  it('a failed load leaves the binding absent for good and reports it once', async () => {
    vi.resetModules();
    vi.doMock('@objectstack/formula/eval-permissions', () => {
      throw new Error('chunk load failed');
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const loader = await import('./evalPermissionsLoader');
      await expect(loader.loadEvalPermissionsAdapter()).resolves.toBeNull();
      await expect(loader.loadEvalPermissionsAdapter()).resolves.toBeNull();
      expect(loader.loadedEvalPermissionsAdapter()).toBeNull();
      const reports = error.mock.calls.filter((call) => String(call[0]).includes('permissions adapter'));
      expect(reports).toHaveLength(1);
      expect(String(reports[0]?.[0])).toContain('current_user.can(object, verb) is not bound');
    } finally {
      error.mockRestore();
      vi.doUnmock('@objectstack/formula/eval-permissions');
    }
  });
});
