/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43601 — a `type: 'modal'` button written on a page opens the page
 * of ITS page's package, in whichever app the page is drawn. The button names
 * no package and no object, so `PageView` says whose page it draws.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('react-router-dom', () => ({
  useParams: () => ({ pageName: 'store_home' }),
  useSearchParams: () => [new URLSearchParams(''), vi.fn()],
  useNavigate: () => vi.fn(),
  useNavigationType: () => 'POP',
  useHref: () => '/',
  useLocation: () => ({ pathname: '/apps/desk/page/store_home', search: '' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', role: 'user', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (k: string, o?: any) => o?.defaultValue ?? o?.name ?? k }),
}));

let storedPage: Record<string, unknown>;
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ pages: [storedPage], objects: [] }),
}));

vi.mock('../MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));

const resolveTargetSpy = vi.fn(async (..._args: unknown[]) => null);
vi.mock('../../hooks/useActionModal', () => ({
  useActionModal: () => ({ modalHandler: vi.fn(), modalElement: null, closeModal: () => {}, resolveModalTarget: resolveTargetSpy }),
}));

/** The page's one button, run through the real action runner `PageView` mounts. */
vi.mock('@object-ui/react', async (orig) => {
  const actual = await (orig as any)();
  return {
    ...actual,
    useAdapter: () => ({}),
    SchemaRenderer: () => {
      const { execute } = actual.useAction();
      return <button onClick={() => void execute({ type: 'modal', target: 'document' })}>Open</button>;
    },
  };
});

// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { PageView } from '../PageView';

beforeEach(() => {
  cleanup();
  resolveTargetSpy.mockClear();
});

describe('a modal button on a page asks for its target in the page\'s package (objectstack#43601)', () => {
  it.each([
    ['a page a package ships', { _packageId: 'com.acme.store' }, [['document', 'com.acme.store']]],
    ['a page no package holds', {}, [['document']]],
  ])('%s', async (_case, decoration, calls) => {
    storedPage = { name: 'store_home', label: 'Store', type: 'app', ...decoration };
    render(<PageView />);
    fireEvent.click(screen.getByText('Open'));
    await waitFor(() => expect(resolveTargetSpy.mock.calls).toEqual(calls));
  });
});
