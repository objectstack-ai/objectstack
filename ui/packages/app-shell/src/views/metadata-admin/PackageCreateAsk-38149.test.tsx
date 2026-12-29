// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38149 — the create ask itself (`PackageCreateAsk.tsx`).
 *
 * Pinned:
 *  - the list holds what the server says this caller may write, never a
 *    kernel package, by name;
 *  - the heuristic pick is pre-selected only when the list holds it, and
 *    Continue waits for a choice;
 *  - "New package…" opens the Packages page's create dialog, and the package
 *    it creates is the answer; closing that dialog without one returns to the
 *    ask;
 *  - Cancel answers `null`, once;
 *  - `usePackageCreateAsk`: a second ask answers the first `null`.
 *
 * The create dialog is a stub here (its own tests are
 * `CreatePackageDialog.namespace.test.tsx` and its neighbours): the subject is
 * the ask's wiring around it.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The source under test reaches `celAuthoring`'s dynamic `@objectstack/lint`
// import; its first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { PkgEntry } from '../studio-design/packages-io';

vi.mock('./PackagesPage.js', () => ({
  CreatePackageDialog: ({ open, onOpenChange, onCreated }: {
    open: boolean;
    onOpenChange: (v: boolean) => void;
    onCreated: (id: string) => void;
  }) =>
    open ? (
      <div data-testid="create-package-stub">
        <button type="button" onClick={() => onCreated('app.fresh')}>create</button>
        <button type="button" onClick={() => onOpenChange(false)}>close</button>
      </div>
    ) : null,
}));

import { tFormat } from './i18n';
import { PackageCreateAskDialog, packageAskOptions, usePackageCreateAsk } from './PackageCreateAsk';
// Pay the source's dynamic loads during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';

afterEach(() => cleanup());

const entry = (id: string, name: string, extra: Partial<PkgEntry> = {}): PkgEntry =>
  ({ id, name, writable: true, ...extra }) as PkgEntry;

const LIST: PkgEntry[] = [
  entry('app.zulu', 'Zulu'),
  entry('app.alpha', 'Alpha'),
  entry('com.vendor.crm', 'Vendor CRM', { writable: false }),
  entry('com.objectstack.setup', 'Setup', { kernel: true }),
];

function open(props: Partial<React.ComponentProps<typeof PackageCreateAskDialog>> = {}) {
  const onAnswer = vi.fn();
  render(<PackageCreateAskDialog open onAnswer={onAnswer} readPackages={async () => LIST} {...props} />);
  return onAnswer;
}

describe('packageAskOptions: the server verdict, kernel packages out, by name (objectstack#38149)', () => {
  it('keeps the writable, drops the read-only and the kernel, and sorts by name', () => {
    expect(packageAskOptions(LIST).map((p) => p.id)).toEqual(['app.alpha', 'app.zulu']);
  });
});

describe('packageAskOptions: a package serving admittedTypes (objectstack#40333, ruling 7867403089 Q2 A)', () => {
  const ORG = entry('com.objectstack.organization-customization', 'Organization customization', {
    admittedTypes: ['position', 'permission', 'view', 'object_extension', 'translation'],
  });
  const WITH_ORG = [...LIST, ORG];

  it('is offered FIRST for a type it admits', () => {
    expect(packageAskOptions(WITH_ORG, 'position').map((p) => p.id)).toEqual([ORG.id, 'app.alpha', 'app.zulu']);
    expect(packageAskOptions(WITH_ORG, 'permission').map((p) => p.id)).toEqual([ORG.id, 'app.alpha', 'app.zulu']);
  });

  it('is left out for a type it does not admit, which the server would refuse', () => {
    expect(packageAskOptions(WITH_ORG, 'dashboard').map((p) => p.id)).toEqual(['app.alpha', 'app.zulu']);
  });

  it('is offered for a view in its place by name, not first (objectstack#42766, merge question 25)', () => {
    expect(packageAskOptions(WITH_ORG, 'view').map((p) => p.id)).toEqual(['app.alpha', ORG.id, 'app.zulu']);
  });

  it('CONTROL: an ask naming no type keeps the name order, as before', () => {
    expect(packageAskOptions(WITH_ORG).map((p) => p.id)).toEqual(['app.alpha', ORG.id, 'app.zulu']);
  });

  it('the dialog asked for a type it does not admit offers no such package', async () => {
    render(
      <PackageCreateAskDialog open type="dashboard" onAnswer={vi.fn()} readPackages={async () => WITH_ORG} />,
    );
    await screen.findByTestId('package-create-ask-option-app.alpha');
    expect(screen.queryByTestId(`package-create-ask-option-${ORG.id}`)).toBeNull();
  });
});

describe('a package that is synced with files (objectstack#46783)', () => {
  const SYNCED = entry('app.synced', 'Synced', { syncedTypes: ['object', 'view'] });
  const note = () => screen.queryByTestId('package-ask-synced-note');

  it('stays on offer for a type it cannot sync, and picking it says what happens', async () => {
    const onAnswer = open({ type: 'flow', readPackages: async () => [...LIST, SYNCED] });
    const option = await screen.findByTestId('package-create-ask-option-app.synced');
    expect(note()).toBeNull();
    fireEvent.click(option);
    expect(note()).toHaveTextContent(tFormat('engine.packageAsk.synced', 'en', { package: 'Synced', type: 'Flow' }));
    fireEvent.click(screen.getByTestId('package-create-ask-option-app.alpha'));
    expect(note()).toBeNull();
    fireEvent.click(option);
    fireEvent.click(screen.getByTestId('package-create-ask-continue'));
    expect(onAnswer).toHaveBeenCalledWith('app.synced');
  });

  it('says it for a pre-selected package too', async () => {
    open({ type: 'flow', preselect: 'app.synced', readPackages: async () => [SYNCED] });
    await waitFor(() => expect(screen.getByTestId('package-ask-synced-note')).toBeVisible());
  });

  it('and says nothing for a type it can sync', async () => {
    open({ type: 'object', preselect: 'app.synced', readPackages: async () => [SYNCED] });
    await screen.findByTestId('package-create-ask-option-app.synced');
    expect(note()).toBeNull();
  });
});

describe('PackageCreateAskDialog (objectstack#38149)', () => {
  it('offers the writable packages only; Continue waits for a choice, then answers it', async () => {
    const onAnswer = open();
    const dialog = await screen.findByTestId('package-create-ask');
    await within(dialog).findByTestId('package-create-ask-option-app.alpha');
    expect(within(dialog).queryByTestId('package-create-ask-option-com.vendor.crm')).toBeNull();
    expect(within(dialog).queryByTestId('package-create-ask-option-com.objectstack.setup')).toBeNull();
    expect(within(dialog).getByTestId('package-create-ask-continue')).toBeDisabled();
    fireEvent.click(within(dialog).getByTestId('package-create-ask-option-app.zulu'));
    fireEvent.click(within(dialog).getByTestId('package-create-ask-continue'));
    expect(onAnswer).toHaveBeenCalledWith('app.zulu');
  });

  it('pre-selects the heuristic pick the list holds, and never one it does not', async () => {
    open({ preselect: 'app.zulu' });
    expect(await screen.findByTestId('package-create-ask-option-app.zulu')).toHaveAttribute('data-state', 'checked');
    cleanup();
    open({ preselect: 'com.vendor.crm' });
    await screen.findByTestId('package-create-ask-option-app.alpha');
    expect(screen.getByTestId('package-create-ask-continue')).toBeDisabled();
  });

  it('Cancel answers null, once', async () => {
    const onAnswer = open();
    fireEvent.click(await screen.findByTestId('package-create-ask-cancel'));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(null);
  });

  it('"New package…" opens the create dialog, and the package it creates is the answer', async () => {
    const onAnswer = open();
    fireEvent.click(await screen.findByTestId('package-create-ask-new'));
    const stub = await screen.findByTestId('create-package-stub');
    expect(screen.queryByTestId('package-create-ask')).toBeNull();
    fireEvent.click(within(stub).getByText('create'));
    expect(onAnswer).toHaveBeenCalledWith('app.fresh');
  });

  it('closing the create dialog without a package returns to the ask, answering nothing', async () => {
    const onAnswer = open();
    fireEvent.click(await screen.findByTestId('package-create-ask-new'));
    fireEvent.click(within(await screen.findByTestId('create-package-stub')).getByText('close'));
    expect(await screen.findByTestId('package-create-ask')).toBeInTheDocument();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('a list that cannot be read says so, and offers no package', async () => {
    open({ readPackages: async () => { throw new Error('HTTP 503'); } });
    expect(await screen.findByTestId('package-create-ask-failed')).toHaveTextContent('HTTP 503');
    expect(screen.getByTestId('package-create-ask-continue')).toBeDisabled();
  });
});

describe('usePackageCreateAsk (objectstack#38149)', () => {
  it('a second ask answers the first null', async () => {
    const { result } = renderHook(() => usePackageCreateAsk());
    let first: Promise<string | null> | undefined;
    act(() => {
      first = result.current.ask();
    });
    act(() => {
      void result.current.ask();
    });
    await waitFor(async () => expect(await first).toBeNull());
  });
});
