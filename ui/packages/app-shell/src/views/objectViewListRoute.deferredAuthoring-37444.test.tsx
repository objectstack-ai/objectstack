// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37444 — the object list route loads no authoring code before its
 * first screen.
 *
 * ## What changed, and what this file pins about it
 *
 * `objectViewViewCrud.tsx` and `objectViewViewSharing.ts` imported the package
 * ask (`./metadata-admin/PackageCreateAsk`) and the designer strings
 * (`./metadata-admin/i18n`) statically, and the ask's dialog was rendered,
 * closed, on every list. Through them the list route's graph held the package
 * page's create dialog, `SchemaForm` and the Studio catalogue. The view config
 * panel and the create-view dialog, both `lazy()`, were also drawn closed on
 * every list, so their chunks were fetched before the list's first screen too.
 * The bundle half (which chunks a list load fetches, and the LCP it costs) is
 * measured on the built console and recorded on the PR. What a unit test CAN
 * pin is that none of those modules is evaluated until someone asks for it.
 *
 * ## The instrument: counted mock factories
 *
 * `vi.mock(path, factory)` runs `factory` the first time the module is
 * imported, and not before. Each count below is the unit-level image of "its
 * chunk was fetched". A STATIC import of one of them anywhere in
 * `ObjectView.tsx`'s graph runs its factory while this file imports
 * `ObjectView`, before any case starts, and the first case reds.
 *
 * ⚠️ The module registry is per FILE, so a load cannot be undone between
 * cases. The case that needs every module unloaded runs first, and each later
 * case asserts the count it STARTS from, so a reorder fails loudly.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const loads = vi.hoisted(() => ({
  packageAsk: 0,
  packagesPage: 0,
  schemaForm: 0,
  designerStrings: 0,
  viewConfigPanel: 0,
  createViewDialog: 0,
}));

const toastError = vi.hoisted(() => vi.fn());

vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { error: toastError, success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() },
}));

vi.mock('../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: [] }),
}));

// A stand-in dialog: open, it offers one package; the case answers with it.
vi.mock('./metadata-admin/PackageCreateAsk', () => {
  loads.packageAsk += 1;
  return {
    PackageCreateAskDialog: ({ open, onAnswer }: { open: boolean; onAnswer: (id: string | null) => void }) => (
      <div data-testid="stub-package-ask" data-open={String(open)}>
        <button type="button" data-testid="stub-package-ask-pick" onClick={() => onAnswer('com.example.pick')} />
      </div>
    ),
    runtimeCreateRefusalText: (notSaved: { reason: string }, locale: string) =>
      notSaved.reason === 'cancelled' ? null : `refused (${notSaved.reason}) in ${locale}`,
  };
});

vi.mock('./metadata-admin/PackagesPage', async (importOriginal) => {
  loads.packagesPage += 1;
  return importOriginal<Record<string, unknown>>();
});

vi.mock('./metadata-admin/SchemaForm', async (importOriginal) => {
  loads.schemaForm += 1;
  return importOriginal<Record<string, unknown>>();
});

vi.mock('./metadata-admin/i18n', async (importOriginal) => {
  loads.designerStrings += 1;
  return importOriginal<Record<string, unknown>>();
});

vi.mock('./ViewConfigPanel', async (importOriginal) => {
  loads.viewConfigPanel += 1;
  return importOriginal<Record<string, unknown>>();
});

vi.mock('./CreateViewDialog', async (importOriginal) => {
  loads.createViewDialog += 1;
  return importOriginal<Record<string, unknown>>();
});

// `objectViewViewCrud` reaches a dynamic `import('@objectstack/lint')`: pay its
// load at collection, never inside a case's clocked window.
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import './ObjectView';
import { reportViewNotSaved, useRuntimeCreateApp } from './objectViewViewCrud';
import { RuntimeCreateNotSavedError } from './runtime-metadata-persistence';

type CreateApp = ReturnType<typeof useRuntimeCreateApp>;

function AskHost({ onApp }: { onApp: (app: CreateApp) => void }) {
  const app = useRuntimeCreateApp();
  onApp(app);
  return app.askDialog;
}

describe('objectstack#37444 — the object list route loads no authoring code before it is asked', () => {
  it('importing the list route evaluates none of the authoring modules', () => {
    expect(loads).toEqual({
      packageAsk: 0,
      packagesPage: 0,
      schemaForm: 0,
      designerStrings: 0,
      viewConfigPanel: 0,
      createViewDialog: 0,
    });
  });

  it('the package ask loads its dialog on the first ask, answers it, and keeps it mounted closed', async () => {
    expect(loads.packageAsk).toBe(0);
    let app: CreateApp | null = null;
    render(
      <MemoryRouter>
        <AskHost onApp={(next) => { app = next; }} />
      </MemoryRouter>,
    );
    // Nothing asked yet: the dialog module is not loaded and nothing is drawn.
    expect(loads.packageAsk).toBe(0);
    expect(screen.queryByTestId('stub-package-ask')).toBeNull();

    let answer: Promise<string | null> | undefined;
    act(() => {
      answer = app!.askPackage({ preselect: null });
    });
    await waitFor(() => expect(screen.getByTestId('stub-package-ask')).toHaveAttribute('data-open', 'true'));
    expect(loads.packageAsk).toBe(1);

    fireEvent.click(screen.getByTestId('stub-package-ask-pick'));
    await expect(answer!).resolves.toBe('com.example.pick');
    // Answered, it closes but stays mounted, so it closes the way it always did.
    await waitFor(() => expect(screen.getByTestId('stub-package-ask')).toHaveAttribute('data-open', 'false'));
  });

  it('a refused view create says why once its words have loaded; a cancelled one says nothing', async () => {
    toastError.mockClear();
    expect(reportViewNotSaved(new Error('other'), 'en')).toBe(false);
    expect(reportViewNotSaved(new RuntimeCreateNotSavedError('caller-refused'), 'zh-CN')).toBe(true);
    // The words are in the designer strings, loaded on the refusal: the toast follows.
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith('refused (caller-refused) in zh-CN');
    expect(reportViewNotSaved(new RuntimeCreateNotSavedError('cancelled'), 'en')).toBe(true);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(toastError).toHaveBeenCalledTimes(1);
  });
});
