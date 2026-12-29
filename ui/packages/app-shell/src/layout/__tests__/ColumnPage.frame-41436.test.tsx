/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The frame of a hand-built column page (ADR-0167 D1 / D3 / D7,
 * objectstack#41436): a Setup settings page draws the console page header as
 * its 48px bar, whose name is plain text, and the page's one `h1` first in a
 * centred 720px or 960px column, with the description under it. A phone
 * draws no bar; the page's actions sit under the title there. Inside Setup
 * too, the frame wins over the header's Setup posture, which stays for
 * Setup's list pages.
 *
 * jsdom applies no stylesheet, so structure and classes are what is asserted.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PAGE_BAR_HEIGHT } from '@object-ui/components';
import { ColumnPage } from '../ColumnPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A window `phone` or desktop wide (`usePhoneViewport` reads `innerWidth`). */
function stubViewport(phone: boolean) {
  vi.stubGlobal('innerWidth', phone ? 390 : 1280);
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: phone,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })),
  );
}

function mount(props: Partial<React.ComponentProps<typeof ColumnPage>> = {}, appName = 'setup') {
  const onRefresh = vi.fn();
  render(
    <MemoryRouter initialEntries={[`/apps/${appName}/page`]}>
      <Routes>
        <Route
          path="/apps/:appName/*"
          element={
            <ColumnPage
              title="Mail"
              subtitle="Outbound email transport."
              icon={<svg data-testid="icon" />}
              badge={<span data-testid="beta">Beta</span>}
              refresh={{ onRefresh, label: 'Refresh' }}
              actions={<button type="button">Send test</button>}
              data-testid="frame"
              {...props}
            >
              <form data-testid="body" />
            </ColumnPage>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  return { onRefresh };
}

describe('the hand-built column page frame (objectstack#41436)', () => {
  it.each(['setup', 'crm'])('under /apps/%s the bar names the page and the one h1 leads the column', (app) => {
    stubViewport(false);
    mount({}, app);
    const bar = screen.getByTestId('page-header');
    expect(bar).toHaveAttribute('data-posture', 'column');
    expect(bar).toHaveClass(PAGE_BAR_HEIGHT);
    expect(within(bar).getByTestId('page-header-name')).toHaveTextContent('Mail');
    expect(within(bar).getByTestId('icon')).toBeTruthy();
    expect(within(bar).queryByRole('heading')).toBeNull();
    expect(within(bar).getByRole('button', { name: 'Send test' })).toBeTruthy();
    expect(within(bar).getByTestId('page-header-refresh')).toBeTruthy();

    const h1s = document.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent('Mail');
    expect(h1s[0]).toHaveClass('page-title');
    const block = h1s[0].closest('[data-page-title-block]') as HTMLElement;
    expect(within(block).getByTestId('beta')).toBeTruthy();
    expect(within(block).getByText('Outbound email transport.').tagName).toBe('P');
    // The column holds the title block first, then the page's content.
    const column = block.parentElement as HTMLElement;
    expect(column).toHaveClass('max-w-180');
    expect(column.firstElementChild).toBe(block);
    expect(column.contains(screen.getByTestId('body'))).toBe(true);
    expect(bar.closest('.max-w-180')).toBeNull();
    expect(screen.getByTestId('frame')).toHaveAttribute('data-page-column', '720');
  });

  it('a page that holds a table asks for the 960px column', () => {
    stubViewport(false);
    mount({ width: 960 });
    expect(screen.getByRole('heading', { level: 1 }).closest('.max-w-240')).not.toBeNull();
    expect(screen.getByTestId('frame')).toHaveAttribute('data-page-column', '960');
  });

  it('a phone draws no bar; the actions sit in the title block, under the title (ADR-0167 D7)', () => {
    stubViewport(true);
    const { onRefresh } = mount();
    expect(screen.queryByTestId('page-header')).toBeNull();
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    const actions = screen.getByTestId('column-page-actions');
    expect(within(actions).getByRole('button', { name: 'Send test' })).toBeTruthy();
    fireEvent.click(within(actions).getByTestId('page-header-refresh'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 1 }).closest('[data-page-title-block]')!.contains(actions)).toBe(true);
  });

  it('a phone prefers the folded face of the actions', () => {
    stubViewport(true);
    mount({ foldedActions: <button type="button">More</button> });
    const actions = screen.getByTestId('column-page-actions');
    expect(within(actions).getByRole('button', { name: 'More' })).toBeTruthy();
    expect(within(actions).queryByRole('button', { name: 'Send test' })).toBeNull();
  });

  it('no description draws no description line', () => {
    stubViewport(false);
    mount({ subtitle: undefined });
    expect(screen.queryByTestId('column-page-description')).toBeNull();
  });
});
