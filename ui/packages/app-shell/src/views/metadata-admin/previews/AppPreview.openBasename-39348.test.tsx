// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39348: the Studio app preview's links open the running app under
 * the console's basename.
 *
 * The console is mounted under `/_console`. The preview's toolbar "Open" link
 * and each nav row's route link were raw anchors on the ROUTER path
 * (`/apps/<app>/…`), so the new tab left the console and the server answered
 * `404 ENDPOINT_NOT_FOUND`. They now go through the router, which applies its
 * basename to the href.
 *
 * The cases:
 *   - under a non-root basename, Open's href is `<basename>/apps/<app>/` and it
 *     still opens in a new tab;
 *   - a nav row's route link carries the basename too, while the route TEXT
 *     shown stays the router path the shell resolves;
 *   - an absolute `url` entry keeps its own address, no basename in front;
 *   - controls: a router at the root, and no router at all (the designer
 *     gallery harness), both give the bare `/apps/<app>/`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import { AppPreview } from './AppPreview';

afterEach(cleanup);

const DRAFT: Record<string, unknown> = {
  name: 'crm',
  label: 'CRM',
  navigation: [
    { id: 'accounts', type: 'object', label: 'Accounts', objectName: 'account' },
    { id: 'docs', type: 'url', label: 'Docs', url: 'https://docs.example.com' },
  ],
};

function preview() {
  return <AppPreview type="app" name="crm" draft={DRAFT} locale="en" />;
}

function renderUnder(basename?: string) {
  const root = basename ?? '';
  return render(
    <MemoryRouter basename={basename} initialEntries={[`${root}/studio`]}>
      {preview()}
    </MemoryRouter>,
  );
}

function openLink(): HTMLAnchorElement {
  return screen.getByText('Open').closest('a') as HTMLAnchorElement;
}

/** The route link whose text is `text` (the text sits in a truncating span inside it, objectstack#42366). */
function linkByText(text: string): HTMLAnchorElement {
  const links = screen
    .getAllByText(text)
    .map((el) => el.closest('a'))
    .filter((a): a is HTMLAnchorElement => a !== null);
  expect(links).toHaveLength(1);
  return links[0];
}

describe('AppPreview links under the console basename (objectstack#39348)', () => {
  it('Open names <basename>/apps/<app>/ and opens in a new tab', () => {
    renderUnder('/_console');
    const a = openLink();
    expect(a.getAttribute('href')).toBe('/_console/apps/crm/');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noreferrer');
  });

  it("a nav row's route link carries the basename; its text stays the router path", () => {
    renderUnder('/_console');
    const a = linkByText('/apps/crm/account');
    expect(a.getAttribute('href')).toBe('/_console/apps/crm/account');
    expect(a.getAttribute('target')).toBe('_blank');
  });

  it('an absolute url entry keeps its own address', () => {
    renderUnder('/_console');
    const a = linkByText('https://docs.example.com');
    expect(a.getAttribute('href')).toBe('https://docs.example.com');
  });

  it('control: a router at the root gives the bare path', () => {
    renderUnder();
    expect(openLink().getAttribute('href')).toBe('/apps/crm/');
    expect(linkByText('/apps/crm/account').getAttribute('href')).toBe('/apps/crm/account');
  });

  it('control: with no router above (the gallery harness) the path is the address', () => {
    render(preview());
    expect(openLink().getAttribute('href')).toBe('/apps/crm/');
    expect(linkByText('/apps/crm/account').getAttribute('href')).toBe('/apps/crm/account');
  });
});
