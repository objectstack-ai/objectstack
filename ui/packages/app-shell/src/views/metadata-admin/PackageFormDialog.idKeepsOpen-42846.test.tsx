// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — the Advanced rows of New Package stay open while the
 * author types in them.
 *
 * A name no id derives from opens Advanced by itself, because the id row is
 * failing. The section closed again at the first keystroke that made the row
 * valid, so typing `com.example.shop` stopped at `com.ex` with the box gone.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// Dynamic imports the dialog's source reaches, paid at collection rather than
// inside a case's clocked window.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { PackageFormDialog } from './PackageFormDialog';
import { t } from './i18n';

vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

// The dialog reads which namespaces are taken as it opens (objectstack#46286): none here.
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"success":true,"data":{"packages":[]}}')));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** By label, whether or not the section is open: a closed row stays mounted. */
const box = (key: string) => screen.getByLabelText(t(key, 'en-US'), { exact: false }) as HTMLInputElement;
const toggle = () => screen.getByTestId('package-form-advanced-toggle');

/** Opened by the form itself: no id derives from this name. */
function openOnUnderivableName() {
  render(<PackageFormDialog mode="create" open onOpenChange={vi.fn()} />);
  fireEvent.change(box('engine.packages.create.name'), { target: { value: '!!!' } });
  expect(toggle()).toHaveAttribute('aria-expanded', 'true');
}

describe('New Package: typing keeps Advanced open (objectstack#42846)', () => {
  it('an id typed by hand is typed to its end', async () => {
    const user = userEvent.setup();
    openOnUnderivableName();
    await user.type(box('engine.packages.create.id'), 'com.example.shop');

    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('textbox', { name: new RegExp(t('engine.packages.create.id', 'en-US')) })).toHaveValue(
      'com.example.shop',
    );
  });

  it('the author can still close it once the rows are valid', async () => {
    const user = userEvent.setup();
    openOnUnderivableName();
    await user.type(box('engine.packages.create.id'), 'com.example.shop');
    await user.click(toggle());

    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(box('engine.packages.create.id')).toHaveValue('com.example.shop');
  });

  it('typing the name alone does not open it (control)', async () => {
    const user = userEvent.setup();
    render(<PackageFormDialog mode="create" open onOpenChange={vi.fn()} />);
    await user.type(box('engine.packages.create.name'), 'Shop');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });
});
