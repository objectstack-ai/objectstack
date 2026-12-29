/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43062 — on a page whose route names no object, a
 * `record:quick_actions` block bound through `dataSource` hands the runner the
 * bound object as `objectName`. The console runtime picks the action door's
 * object as `action.objectName || routeObject`, so a declared same-origin
 * `api` action on the bound object now goes through the door
 * (`/api/v1/actions/<object>/<action>`), as it does from the toolbar, and not
 * to its absolute target.
 *
 * The pin lives here, not beside the plugin-detail tests: `plugin-detail`
 * cannot import the console runtime (`app-shell` depends on it, not the other
 * way round). It mounts the real runtime with no route object, the real
 * `ActionProvider` / `ActionRunner` and the real block; only the network and
 * the router are stood in for.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ActionProvider, RecordContextProvider } from '@object-ui/react';
import '@objectstack/formula/eval-permissions';
import { RecordQuickActionsRenderer } from '@object-ui/plugin-detail';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));
vi.mock('../useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(async () => ({ success: true })),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => ({}) }));
vi.mock('sonner', () => {
  const fn: any = vi.fn();
  fn.error = vi.fn();
  fn.success = vi.fn();
  fn.info = vi.fn();
  return { toast: fn };
});

import { useConsoleActionRuntime } from '../useConsoleActionRuntime';

/** A declared same-origin api action with no params: the click goes straight to the network. */
const RECALC = {
  name: 'recalc_organization',
  label: 'Recalculate',
  type: 'api',
  target: '/api/v1/orgs/recalc',
  locations: ['record_page'],
};
const ORG_OBJECT = { name: 'sys_organization', fields: {}, actions: [RECALC] };
const RECORD = { id: 'org_1', name: 'Acme Holdings' };

/** A page runtime with NO route object, as a `dataSource`-bound page mounts it. */
function UnroutedPage({ children }: { children: React.ReactNode }) {
  const runtime = useConsoleActionRuntime({ dataSource: {}, objects: [ORG_OBJECT] as any[] });
  return (
    <ActionProvider {...runtime.actionProviderProps}>
      {children}
      {runtime.dialogs}
    </ActionProvider>
  );
}

beforeEach(() => {
  authFetchSpy.mockReset();
  authFetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, data: { ok: true } }) });
});
afterEach(() => cleanup());

describe('objectstack#43062 — a dataSource-bound quick action reaches the action door with the bound object', () => {
  it('a declared api action on the bound object is sent to the door, not to its absolute target', async () => {
    render(
      <RecordContextProvider objectName="sys_organization" recordId={RECORD.id} data={RECORD}>
        <UnroutedPage>
          <RecordQuickActionsRenderer schema={{ actions: [RECALC] } as any} />
        </UnroutedPage>
      </RecordContextProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Recalculate' }));
    });

    await waitFor(() => expect(authFetchSpy).toHaveBeenCalledTimes(1));
    const [url, init] = authFetchSpy.mock.calls[0] as [string, any];
    expect(String(url).endsWith('/api/v1/actions/sys_organization/recalc_organization')).toBe(true);
    expect(JSON.parse(init.body)).toMatchObject({ recordId: 'org_1' });
  });
});
