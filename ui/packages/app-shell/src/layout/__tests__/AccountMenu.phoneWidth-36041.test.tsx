// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account menu stays inside a phone screen in every interface language
 * (objectstack#36041).
 *
 * The menu sizes to its longest line. At 375 px, with the desktop notification
 * hint showing (a blocked or unsupported Notification API, as on iOS Safari),
 * the German, French, Russian, Spanish and Portuguese hints widened it past the
 * screen, and the language control rode off the right edge with it: the
 * language list could not be opened at all. Below `md` the menu is now capped
 * at the screen less a 1 rem gutter each side, so long lines wrap.
 *
 * Language is one row since objectstack#39902: it opens a dialog, outside the
 * menu, whose cells sit in one column below 768 px.
 *
 * jsdom has no layout, so what is pinned here is what the menu asks for: the
 * phone-only cap on the content, the dialog's one-column grid below 768 px,
 * and that every language cell picks its language. The 375 px readings in all eleven languages, before
 * and after, are in the pull request.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SidebarProvider } from '@object-ui/components';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Lin Yue', email: 'linyue@example.com' },
    signOut: vi.fn(),
    isAuthEnabled: true,
    organizations: [],
    activeOrganization: null,
    isOrganizationsLoading: false,
    getAuthConfig: undefined,
  }),
  getUserInitials: () => 'LY',
}));

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: [] }),
}));

import { AccountMenu } from '../AccountMenu';

/** The phone-only cap: the screen less a 1 rem gutter each side. */
const PHONE_CAP = 'max-md:max-w-[calc(100vw-2rem)]';

const classesOf = (el: Element) => el.className.split(/\s+/);

function mount(trigger: 'avatar' | 'sidebar', language = 'de') {
  const menu = <AccountMenu trigger={trigger} />;
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>{trigger === 'sidebar' ? <SidebarProvider>{menu}</SidebarProvider> : menu}</MemoryRouter>
    </I18nProvider>,
  );
}

/** Open the account menu from its trigger and return its content. */
function openAccountMenu(): HTMLElement {
  const trigger = screen.getAllByRole('button', { name: 'Kontomenü' })[0];
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.getAllByRole('menu')[0];
}

/** Choose the Language row inside the account menu and return the dialog. */
async function openLanguageDialog(menu: HTMLElement): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(within(menu).getByTestId('account-menu-language'));
  });
  return screen.findByTestId('language-dialog');
}

beforeEach(() => {
  document.documentElement.lang = '';
});

describe('the account menu at phone width (objectstack#36041)', () => {
  it('caps the menu at the screen less the gutter below md, and only below md', () => {
    mount('avatar');
    const classes = classesOf(openAccountMenu());
    expect(classes).toContain(PHONE_CAP);
    // Desktop keeps today's width: no unscoped max width rides on the content.
    expect(classes.filter((c) => c.startsWith('max-w-'))).toEqual([]);
  });

  it('the language dialog lays its cells in one column below md, three from md, and scrolls', async () => {
    mount('avatar');
    const dialog = await openLanguageDialog(openAccountMenu());
    const grid = within(dialog).getByTestId('language-dialog-option-grid');
    expect(classesOf(grid)).toEqual(expect.arrayContaining(['grid-cols-1', 'md:grid-cols-3']));
    expect(classesOf(dialog)).toContain('max-h-[85vh]');
    expect(within(grid).getAllByRole('button')).toHaveLength(PLATFORM_LOCALE_TAGS.length);
    // Every cell is a 44 px target.
    for (const cell of within(grid).getAllByRole('button')) expect(classesOf(cell)).toContain('min-h-11');
  });

  it('picks every language from the dialog', async () => {
    const { container } = mount('avatar');
    const picked: string[] = [];
    for (let i = 0; i < PLATFORM_LOCALE_TAGS.length; i++) {
      // The trigger is found by its role in the DOM, not its name: the menu
      // relabels in each language it picks.
      const trigger = container.querySelector('button[aria-haspopup="menu"]');
      if (!trigger) throw new Error('no account menu trigger');
      fireEvent.keyDown(trigger, { key: 'Enter' });
      const dialog = await openLanguageDialog(screen.getAllByRole('menu')[0]);
      const cells = within(within(dialog).getByTestId('language-dialog-option-grid')).getAllByRole('button');
      expect(cells).toHaveLength(PLATFORM_LOCALE_TAGS.length);
      await act(async () => {
        fireEvent.click(cells[i]);
      });
      // A pick closes the dialog itself.
      await waitFor(() => expect(screen.queryByTestId('language-dialog')).toBeNull());
      picked.push(document.documentElement.lang);
    }
    expect([...picked].sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
  });

  it('CONTROL — the desktop sidebar trigger keeps its placement: above, aligned to the start', () => {
    mount('sidebar');
    fireEvent.keyDown(screen.getByTestId('sidebar-account-menu'), { key: 'Enter' });
    const menu = screen.getAllByRole('menu')[0];
    expect(menu.getAttribute('data-side')).toBe('top');
    expect(menu.getAttribute('data-align')).toBe('start');
  });
});
