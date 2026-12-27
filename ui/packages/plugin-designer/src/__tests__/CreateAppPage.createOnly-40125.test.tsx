// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40125 — the bare Create app page (mounted with no host `saveApp`)
 * saves through `client.meta.saveItem`, and that save is a CREATE: it says so
 * (`createOnly`), so an app of the name already stored is refused
 * `409 METADATA_CONFLICT` and nothing is written over it. The refusal is said
 * naming the identifier once; nothing is navigated to and no success is told.
 *
 * Control: the Edit app page's save of an existing app sends no create intent.
 * The mocks are `AppWizard.specDocument-10867.test.tsx`'s.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const saveItem = vi.fn();
const navigate = vi.fn();
const apps: Record<string, unknown>[] = [];
let routeParams: Record<string, string> = {};
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));

vi.mock('react-router-dom', () => ({
  useParams: () => routeParams,
  useNavigate: () => navigate,
  useSearchParams: () => [new URLSearchParams()],
}));

const OBJECTS = [{ name: 'account', label: 'Account', pluralLabel: 'Accounts', icon: 'Building' }];

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useAdapter: () => ({
      getClient: () => ({ meta: { saveItem } }),
      getAuthoredItem: async (type: string, name: string) => {
        if (type === 'object') return OBJECTS.find((o) => o.name === name) ?? null;
        const served = apps.find((a) => a.name === name);
        return served ? Object.fromEntries(Object.entries(served).filter(([k]) => !k.startsWith('_'))) : null;
      },
    }),
    useMetadata: () => ({ apps, objects: OBJECTS, refresh: () => Promise.resolve() }),
  };
});

vi.mock('sonner', () => ({ toast }));

import { CreateAppPage } from '../pages/CreateAppPage';
import { EditAppPage } from '../pages/EditAppPage';

const next = () => fireEvent.click(screen.getByTestId('wizard-next'));

async function createAcme() {
  render(<CreateAppPage />);
  fireEvent.change(screen.getByTestId('app-name-input'), { target: { value: 'acme_crm' } });
  fireEvent.change(screen.getByTestId('app-title-input'), { target: { value: 'Acme CRM' } });
  next(); // → objects
  fireEvent.click(screen.getByTestId('object-card-account'));
  next(); // → navigation
  await screen.findByTestId('wizard-step-navigation-content');
  next(); // → branding
  fireEvent.click(screen.getByTestId('wizard-complete'));
  await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
  saveItem.mockReset();
  saveItem.mockResolvedValue({});
  navigate.mockReset();
  for (const fn of Object.values(toast)) fn.mockReset();
  apps.length = 0;
  routeParams = {};
  localStorage.clear();
});
afterEach(() => cleanup());

describe('objectstack#40125 — the bare Create app page saves a create', () => {
  it('sends createOnly with the save', async () => {
    await createAcme();
    expect(saveItem.mock.calls[0]!.slice(0, 2)).toEqual(['app', 'acme_crm']);
    expect(saveItem.mock.calls[0]![3]).toEqual({ createOnly: true });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/apps/acme_crm'));
  });

  it('an app of the name already stored: refused, said naming the identifier once; no success, no navigation', async () => {
    saveItem.mockRejectedValueOnce(
      Object.assign(new Error('app/acme_crm: this save is a create (createOnly), but "acme_crm" already exists'), {
        code: 'METADATA_CONFLICT',
        httpStatus: 409,
      }),
    );
    await createAcme();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    const said = String(toast.error.mock.calls[0]![0]);
    expect(said).toContain('“acme_crm”');
    expect(said.split('acme_crm').length - 1).toBe(1);
    expect(toast.success).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('CONTROL — any other refusal is said as it came', async () => {
    saveItem.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { code: 'PERMISSION_DENIED', httpStatus: 403 }));
    await createAcme();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Forbidden'));
  });

  it('CONTROL — the Edit app page saves the existing app with no create intent', async () => {
    apps.push({ name: 'acme_crm', label: 'Acme CRM', navigation: [{ id: 'account', type: 'object', label: 'Accounts', objectName: 'account' }] });
    routeParams = { editAppName: 'acme_crm' };
    render(<EditAppPage />);
    await screen.findByTestId('edit-app-page');
    next();
    next();
    await screen.findByTestId('wizard-step-navigation-content');
    next();
    fireEvent.click(screen.getByTestId('wizard-complete'));
    await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(1));
    expect((saveItem.mock.calls[0]![3] as { createOnly?: unknown } | undefined)?.createOnly).toBeUndefined();
  });
});
