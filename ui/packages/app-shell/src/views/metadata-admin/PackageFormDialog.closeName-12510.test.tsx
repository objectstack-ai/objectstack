// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#12510 — the New package dialog closes through a named button.
 *
 * The 2026-10-15 test pass read the dialog's close button as a button with no
 * name; the browser's computed tree names it "Close" (the dialog primitive's
 * screen-reader label). This pins the name by role, with the dialog's own
 * submit and cancel, so a change that drops that label turns red.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { PackageFormDialog } from './PackageFormDialog';
// Dynamic imports the source under test reaches: their first load is paid here, at
// collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

// The dialog reads which namespaces are taken as it opens (objectstack#46286): none here.
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"success":true,"data":{"packages":[]}}')));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the New package dialog names its controls (objectui#12510)', () => {
  it('the close button is named "Close", beside Cancel and Create package', () => {
    render(<PackageFormDialog mode="create" open onOpenChange={() => {}} onSaved={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /close/i })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('package-form-submit')).toHaveAccessibleName('Create package');
  });
});
