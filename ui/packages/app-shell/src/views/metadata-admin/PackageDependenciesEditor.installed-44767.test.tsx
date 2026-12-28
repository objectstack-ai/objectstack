// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44767 — the package dialog's Dependencies row offers the
 * installed packages by name and fills in a range on the installed version; a
 * hand-typed id and range still work. A caller may hand the dialog one
 * dependency to open with.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@object-ui/i18n';
// The source under test loads these lazily: pay that load at collection.
import '@objectstack/formula';
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { PackageFormDialog, type ManifestRecord, type PackageDependencyPrefill } from './PackageFormDialog';

vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

const OWN: ManifestRecord = { id: 'com.acme.own', name: 'Acme Own', version: '0.1.0', type: 'app', namespace: 'own' };
const HOTCRM = 'app.objectstack.hotcrm';
const LISTED = [
  { manifest: OWN, writable: true },
  { manifest: { id: HOTCRM, name: 'HotCRM', version: '7.1.0', scope: 'project' }, writable: false },
  { manifest: { id: 'com.acme.stock', name: 'Stock', version: '0.4.2', scope: 'project' }, writable: false },
  { manifest: { id: 'com.acme.next', name: 'Next', version: '2.0.0-beta.1', scope: 'project' }, writable: false },
  { manifest: { id: 'com.objectstack.plugin-auth', name: 'Auth', version: '19.0.0', scope: 'system' }, writable: false },
];

let reads: string[];
let patched: Array<Record<string, unknown>>;
let listOk: boolean;

beforeEach(() => {
  reads = [];
  patched = [];
  listOk = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (init.method === 'PATCH') {
        patched.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ success: true, data: { manifest: OWN } }), { status: 200 });
      }
      reads.push(String(url));
      return listOk
        ? new Response(JSON.stringify({ success: true, data: LISTED }), { status: 200 })
        : new Response(JSON.stringify({ success: false, error: { code: 'X', message: 'down' } }), { status: 503 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openEdit(manifest: ManifestRecord = OWN, dependency?: PackageDependencyPrefill) {
  render(<PackageFormDialog mode="edit" open onOpenChange={vi.fn()} manifest={manifest} dependency={dependency} />);
}
const rows = () => screen.queryAllByTestId('package-dependency-row');
const nameOf = (row: HTMLElement) => within(row).getByLabelText('Package');
const rangeOf = (row: HTMLElement) => within(row).getByLabelText('Version range') as HTMLInputElement;
const offered = () => screen.queryAllByRole('option').map((o) => o.textContent);

async function save(): Promise<Record<string, unknown>> {
  await userEvent.click(screen.getByTestId('package-form-submit'));
  await waitFor(() => expect(patched).toHaveLength(1));
  return patched[0];
}

describe('PackageDependenciesEditor — the name box offers the installed packages', () => {
  it('keyboard only: open, type part of a name, arrow, Enter; the range follows and focus returns', async () => {
    openEdit();
    await userEvent.click(await screen.findByRole('button', { name: 'Add dependency' }));
    const box = nameOf(rows()[0]);
    box.focus();
    await userEvent.keyboard('{Enter}');
    // By name; not this package itself, not the platform's own.
    await waitFor(() => expect(offered()).toEqual(['HotCRM', 'Next', 'Stock']));
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(nameOf(rows()[0])).toHaveTextContent('Stock');
    // 0.x: the caret keeps the part that admits the installed version.
    expect(rangeOf(rows()[0]).value).toBe('^0.4.0');
    expect(within(rows()[0]).getByTestId('package-dependency-installed')).toHaveTextContent('com.acme.stock Installed: 0.4.2');
    await waitFor(() => expect(box).toHaveFocus());

    // Another choice moves a range nobody typed; Escape closes without a choice.
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('hot{Enter}');
    expect(rangeOf(rows()[0]).value).toBe('^7.0.0');
    await waitFor(() => expect(box).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryAllByRole('option')).toHaveLength(0));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect((await save()).dependencies).toEqual({ [HOTCRM]: '^7.0.0' });
  });

  it('a typed id and range still work, and a typed range is kept when the package is chosen after it', async () => {
    openEdit();
    await userEvent.click(await screen.findByRole('button', { name: 'Add dependency' }));
    await userEvent.type(rangeOf(rows()[0]), '~1.2.0');
    await userEvent.click(nameOf(rows()[0]));
    await userEvent.keyboard('@acme/core{Enter}');
    expect(nameOf(rows()[0])).toHaveTextContent('@acme/core');
    expect(rangeOf(rows()[0]).value).toBe('~1.2.0');
    expect((await save()).dependencies).toEqual({ '@acme/core': '~1.2.0' });
  });

  it('a package another row names is not offered again; an unreadable installed version leaves the range empty', async () => {
    openEdit({ ...OWN, dependencies: { [HOTCRM]: '^6.0.0' } });
    await waitFor(() => expect(nameOf(rows()[0])).toHaveTextContent('HotCRM'));
    await userEvent.click(screen.getByRole('button', { name: 'Add dependency' }));
    await userEvent.click(nameOf(rows()[1]));
    expect(offered()).toEqual(['Next', 'Stock']);
    await userEvent.click(screen.getByRole('option', { name: /^Next/ }));
    expect(rangeOf(rows()[1]).value).toBe('');
    // The stored row is not touched.
    expect(rangeOf(rows()[0]).value).toBe('^6.0.0');
  });

  it('the installed packages are offered by their served names', async () => {
    const resources = { en: { app: { packages: { [HOTCRM]: { name: 'Customers' } } } } };
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false, resources }}>
        <PackageFormDialog mode="edit" open onOpenChange={vi.fn()} manifest={OWN} />
      </I18nProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Add dependency' }));
    await userEvent.click(nameOf(rows()[0]));
    await waitFor(() => expect(offered()).toEqual(['Customers', 'Next', 'Stock']));
    await userEvent.click(screen.getByRole('option', { name: 'Customers' }));
    expect(nameOf(rows()[0])).toHaveTextContent('Customers');
  });

  it('while the list is being read the box says that, not that nothing matches', async () => {
    let answer = () => {};
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    const serve = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      await gate;
      return serve(url, init);
    }));
    openEdit();
    await userEvent.click(await screen.findByRole('button', { name: 'Add dependency' }));
    await userEvent.click(nameOf(rows()[0]));
    expect(screen.getByRole('listbox')).toHaveTextContent('Loading…');
    expect(screen.queryByText('No installed package matches.')).toBeNull();
    answer();
    await waitFor(() => expect(offered()).toEqual(['HotCRM', 'Next', 'Stock']));
    expect(screen.getByRole('listbox')).not.toHaveTextContent('Loading…');
  });

  it('a list that cannot be read leaves the box taking a typed id', async () => {
    listOk = false;
    openEdit();
    await userEvent.click(await screen.findByRole('button', { name: 'Add dependency' }));
    await waitFor(() => expect(reads.length).toBeGreaterThan(0));
    await userEvent.click(nameOf(rows()[0]));
    await userEvent.keyboard('com.acme.core{Enter}');
    expect(nameOf(rows()[0])).toHaveTextContent('com.acme.core');
  });

  it('a package with no dependency asks for no list', async () => {
    openEdit();
    await screen.findByRole('button', { name: 'Add dependency' });
    expect(reads).toHaveLength(0);
  });
});

describe('PackageDependenciesEditor — a row with a problem', () => {
  const problemOf = (row: HTMLElement) => within(row).queryByTestId('package-dependency-problem')?.textContent;
  const submit = () => screen.getByTestId('package-form-submit');

  it('a row with no package, or with one another row names, has its name box marked invalid', async () => {
    openEdit({ ...OWN, dependencies: { [HOTCRM]: '^6.0.0' } });
    await waitFor(() => expect(nameOf(rows()[0])).toHaveTextContent('HotCRM'));
    await userEvent.click(screen.getByRole('button', { name: 'Add dependency' }));
    expect(nameOf(rows()[1])).toHaveAttribute('aria-invalid', 'true');
    await userEvent.click(nameOf(rows()[1]));
    await userEvent.keyboard(`${HOTCRM}{Enter}`);
    expect(problemOf(rows()[1])).toBe('This package is already listed.');
    expect(nameOf(rows()[1])).toHaveAttribute('aria-invalid', 'true');
    expect(nameOf(rows()[0])).not.toHaveAttribute('aria-invalid');
    expect(submit()).toBeDisabled();
  });

  it('an empty version range is said under the row and keeps Save disabled until one is typed', async () => {
    openEdit();
    await userEvent.click(await screen.findByRole('button', { name: 'Add dependency' }));
    await userEvent.click(nameOf(rows()[0]));
    // A pre-release: no range admits it, so none is filled in.
    await userEvent.click(await screen.findByRole('option', { name: /^Next/ }));
    expect(problemOf(rows()[0])).toBe('Enter a version range.');
    expect(rangeOf(rows()[0])).toHaveAttribute('aria-invalid', 'true');
    expect(nameOf(rows()[0])).not.toHaveAttribute('aria-invalid');
    expect(submit()).toBeDisabled();
    await userEvent.type(rangeOf(rows()[0]), ' ');
    expect(submit()).toBeDisabled();
    await userEvent.type(rangeOf(rows()[0]), '^2.0.0');
    expect(problemOf(rows()[0])).toBeUndefined();
    expect(rangeOf(rows()[0])).not.toHaveAttribute('aria-invalid');
    expect(submit()).toBeEnabled();
  });

  it('a dialog that opens with an empty range says so at once, with Save disabled', async () => {
    openEdit(OWN, { id: 'com.acme.next', range: '' });
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(problemOf(rows()[0])).toBe('Enter a version range.');
    expect(submit()).toBeDisabled();
  });
});

describe('PackageFormDialog — a dependency the caller fills in', () => {
  it('opens as a row of the draft and is saved with it', async () => {
    openEdit(OWN, { id: HOTCRM, range: '^7.0.0' });
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rangeOf(rows()[0]).value).toBe('^7.0.0');
    expect(screen.getByTestId('package-form-submit')).toBeEnabled();
    expect((await save()).dependencies).toEqual({ [HOTCRM]: '^7.0.0' });
  });

  it('a package already declared gets no second row and keeps its range', async () => {
    openEdit({ ...OWN, dependencies: { [HOTCRM]: '^6.0.0' } }, { id: HOTCRM, range: '^7.0.0' });
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rangeOf(rows()[0]).value).toBe('^6.0.0');
    expect(await save()).not.toHaveProperty('dependencies');
  });
});
