// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The console's new-package doors outside Setup → Packages (Home, 「Add
 * app」, `/ai`) open the New Package dialog over the page the author is on.
 * They used to navigate to Setup → Packages (「已安装应用」) with the dialog
 * open, which read as being thrown onto an administration list. Real
 * subjects: the host, `useNewPackageDoor` and `addAppEntryClick`; the
 * capability answer is stubbed and the dialog is replaced by a marker, since
 * the dialog itself has its own suites.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

let holds = true;
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ hasCapabilities: () => holds }),
}));
vi.mock('../../views/metadata-admin/PackagesPage.js', () => ({
  CreatePackageDialog: ({ open, onCreated }: { open: boolean; onCreated: (id: string) => void }) =>
    open ? (
      <div data-testid="create-package-dialog">
        <button type="button" data-testid="fake-create" onClick={() => onCreated('com.acme.crm')} />
      </div>
    ) : null,
}));

// The host's lazy dialog module reaches dynamic `import('@objectstack/metadata-core')` and
// `import('@objectstack/lint')`: pay their loads at collection, never inside a case's
// clocked window (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/lint';
import { NewPackageDialogHost } from '../NewPackageDialogHost';
import { useNewPackageDoor } from '../useNewPackageDoorPath';
import { addAppEntryClick } from '../useAddAppEntries';
import { Hammer } from 'lucide-react';

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{loc.pathname + loc.search}</span>;
}

function Door() {
  const door = useNewPackageDoor();
  const entry = { key: 'new-in-studio', to: door.to, onSelect: door.open, label: 'New blank app', icon: Hammer };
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

describe('new-package doors open the dialog in place', () => {
  it('opens the dialog over the current page and stays on it', async () => {
    renderAt(true);
    fireEvent.click(screen.getByTestId('door'));
    expect(await screen.findByTestId('create-package-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/home');
  });

  it('a created package lands in Studio on it', async () => {
    renderAt(true);
    fireEvent.click(screen.getByTestId('door'));
    fireEvent.click(await screen.findByTestId('fake-create'));
    expect(screen.getByTestId('where').textContent).toContain('com.acme.crm');
    expect(screen.queryByTestId('create-package-dialog')).toBeNull();
  });

  it('CONTROL: without the host the door still follows its link to Setup → Packages', () => {
    renderAt(false);
    fireEvent.click(screen.getByTestId('door'));
    expect(screen.getByTestId('where')).toHaveTextContent('new=package');
  });

  it('CONTROL: a non-holder keeps the link (Setup → Packages is not theirs to open)', () => {
    holds = false;
    renderAt(true);
    fireEvent.click(screen.getByTestId('door'));
    expect(screen.queryByTestId('create-package-dialog')).toBeNull();
    expect(screen.getByTestId('where')).not.toHaveTextContent('/home');
  });
});
