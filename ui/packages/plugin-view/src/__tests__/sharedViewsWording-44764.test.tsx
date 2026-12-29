/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44764 — the views dialog lists the shared views only; a reader's
 * own views are renamed and deleted in the view switcher. The dialog used to
 * say "every view in this object", so a view just saved looked lost.
 *
 * Every pack's description names the switcher's own section for the reader's
 * views, so the sentence and the section cannot drift apart. The components'
 * inline English is the `en` pack's.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { builtInLocales } from '@object-ui/i18n/locales';
import { ManageViewsDialog } from '../ManageViewsDialog';
import { ViewTabBar } from '../ViewTabBar';

type Tag = keyof typeof builtInLocales;
const VIEW = { id: 'a', label: 'All', type: 'grid' };

afterEach(cleanup);

describe('Manage views speaks of shared views (objectstack#44764)', () => {
  it.each(Object.keys(builtInLocales) as Tag[])('%s: the description names the switcher section that holds a reader\'s own views', (tag) => {
    const { view } = builtInLocales[tag];
    expect(view.manageViewsDescription).toContain(view.switcher.myViews);
  });

  it('without a provider the dialog draws the en pack sentence', () => {
    render(<ManageViewsDialog open onOpenChange={vi.fn()} views={[VIEW]} />);
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(builtInLocales.en.view.manageViewsDescription);
  });

  it('without a provider the tab menu draws the en pack entry, and it speaks of shared views', () => {
    render(<ViewTabBar views={[VIEW]} activeViewId="a" onViewChange={vi.fn()} onManageViews={vi.fn()} />);
    fireEvent.contextMenu(screen.getByText('All'));
    const entry = screen.getByTestId('context-menu-manage-a');
    expect(entry).toHaveTextContent(builtInLocales.en.view.manageAllViews);
    expect(entry).toHaveTextContent(/shared views/i);
  });
});
