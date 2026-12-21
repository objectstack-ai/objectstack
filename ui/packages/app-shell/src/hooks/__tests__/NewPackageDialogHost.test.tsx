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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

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
const refresh = vi.fn(async () => {});
vi.mock('../../providers/MetadataProvider.js', () => ({
  useMetadata: () => ({ refresh }),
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
  refresh.mockClear();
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

  it('a created app opens, after the app list is read again', async () => {
    renderAt(true);
    fireEvent.click(screen.getByTestId('door'));
    fireEvent.click(await screen.findByTestId('fake-create'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/apps/field_service'));
    expect(refresh).toHaveBeenCalledWith('app');
    expect(screen.queryByTestId('new-blank-app-dialog')).toBeNull();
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
