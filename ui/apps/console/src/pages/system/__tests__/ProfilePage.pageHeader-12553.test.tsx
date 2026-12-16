// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Profile — the page is named by the console's one page header, the one an
 * object list, a dashboard and the Approvals Inbox draw (objectui#12553).
 *
 * The page drew its own `h1` with a subtitle line beneath it, and no icon. It
 * now renders `ConsolePageHeader`, the console page header
 * `@object-ui/app-shell` exports: the title and the subtitle beside it, in one
 * row. A page that drew no icon gets no chip. The same page answers
 * `/system/profile` and the Account app's `account:profile_card` ref, which
 * `ComponentNavView` mounts bare, so neither host draws a second header.
 *
 * What this file pins, through the real page and the real header:
 *   - `page-header` holds the page's one `h1` and the subtitle in the title's
 *     row, each through its unchanged `profile.*` key, with no icon chip;
 *   - the header spans the page above the padded body, not inside it.
 *
 * jsdom applies no stylesheet, so structure is what is asserted; the one-row
 * shape and its `sm` breakpoint are app-shell's `PageHeader.oneRow-12423` pins.
 *
 * Since ADR-0167 D1 / D3 (objectstack#41436) the page is a column page: the
 * header above is its 44px bar, whose name is plain text, and the page's one
 * `h1` is the title first in the centred column (`ConsoleColumnPage`). The
 * pins below are that frame's.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';

const { ADAPTER } = vi.hoisted(() => ({
  // A STABLE adapter, as the app's provider hands out (see the sibling suites).
  ADAPTER: { findOne: async () => ({ id: 'usr_1' }), update: async () => ({}) },
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'usr_1', name: 'Ada', email: 'ada@example.com' },
    updateUser: async () => {},
    isLoading: false,
    changePassword: async () => {},
    setInitialPassword: async () => {},
    hasLocalPassword: async () => true,
  }),
}));

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUpload: () => ({ upload: async () => ({ url: '' }) }),
}));

/** Each call site's key, so the pin names the pack key it reads. */
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (key: string) => `«${key}»`, offerableLanguages: ['en'] }),
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ isLoaded: true, checkField: () => true }),
}));

// Imported after the mocks so the page picks them up.
const { ProfilePage } = await import('../ProfilePage');

afterEach(cleanup);

/** Render, and let the page's first paint settle. */
async function renderPage() {
  const utils = render(<ProfilePage />);
  await waitFor(() => expect(document.getElementById('profile-name')).toBeInTheDocument());
  return utils;
}

describe('Profile — a column page (objectui#12553, objectstack#41436)', () => {
  it('the one h1 is first in the 720px column with the subtitle under it; the bar names the page', async () => {
    const { container } = await renderPage();
    const bar = screen.getByTestId('page-header');
    expect(bar).toHaveAttribute('data-posture', 'column');
    expect(within(bar).getByTestId('page-header-name')).toHaveTextContent('«profile.title»');
    expect(bar.querySelector('h1')).toBeNull();
    expect(bar.querySelector('svg')).toBeNull();

    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('«profile.title»');
    expect(h1s[0]).toHaveClass('page-title');
    const block = h1s[0].closest('[data-page-title-block]') as HTMLElement;
    expect(within(block).getByText('«profile.subtitle»').tagName).toBe('P');
  });

  it('the bar spans the page above the column, and the body is in the column', async () => {
    await renderPage();
    const bar = screen.getByTestId('page-header');
    expect(bar.closest('.max-w-180')).toBeNull();
    const column = screen.getByRole('heading', { level: 1 }).closest('.max-w-180') as HTMLElement;
    expect(column).not.toBeNull();
    expect(column.contains(document.getElementById('profile-name'))).toBe(true);
  });
});
