/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `page:header` record chrome draws its favorite star only where the
 * host wires a toggle (objectui#12427).
 *
 * The star is a control that stores something, so it draws only when the
 * `RecordContext` carries `onToggleFavorite`. Without one, the chip used to
 * draw a star that flipped on its own local state and stored nothing; it now
 * draws none. Metadata does not control it: an authored `showStar` changes
 * nothing, because `@objectstack/spec` 18 retires the key (objectui#12627).
 *
 * Pinned through the real `SchemaRenderer` and registry, on the record-chip
 * layout `page:header` draws inside a `RecordContextProvider` (the harness of
 * `page-header-record-picture-11383`), under a real English `I18nProvider`
 * so the star is named as a user hears it. Every case first proves the record
 * chip is really there, so "no star" cannot pass on a header that drew
 * nothing at all.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import { ActionProvider, RecordContextProvider, SchemaRenderer } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { ComponentRegistry } from '@object-ui/core';
// Registers every renderer at module scope, not in a hook
// (object-ui/no-dynamic-import-in-test-hook, objectui#3010).
import '../renderers';
// `page`'s react-page loads it with a dynamic import; paid at collection, not
// inside a case's clocked window (check:test-source-alias).
import '@object-ui/react-runtime';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const OBJECT = {
  name: 'crm_account',
  label: 'Account',
  nameField: 'name',
  fields: { name: { type: 'text', label: 'Name' } },
};

interface HostFavorite {
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  favoriteElsewhere?: { appLabel: string; onOpen: () => void; onRemove: () => void } | null;
}

function renderHeader(host: HostFavorite, node: Record<string, unknown> = { type: 'page:header' }) {
  const utils = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <ActionProvider>
        <RecordContextProvider
          objectName="crm_account"
          recordId="rec-1"
          data={{ id: 'rec-1', name: 'Acme' }}
          objectSchema={OBJECT}
          {...host}
        >
          <SchemaRenderer schema={node as never} />
        </RecordContextProvider>
      </ActionProvider>
    </I18nProvider>,
  );
  const header = utils.container.querySelector('header');
  expect(header, 'the page:header root').not.toBeNull();
  expect(header!.querySelector('h1')?.textContent, 'the record chip title').toBe('Acme');
  // The chip's copy-id button sits in the same row as the star, so the row
  // itself is drawn in every case below.
  expect(header!.querySelector('button[aria-label="Copy record ID"]'), 'the chip copy-id button').not.toBeNull();
  return { ...utils, header: header as HTMLElement };
}

/** The chip's favorite star: the one toggle button with `aria-pressed`. */
function stars(header: HTMLElement): HTMLButtonElement[] {
  return Array.from(header.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'));
}

describe('page:header record chrome: the favorite star draws only where the host wires a toggle (objectui#12427)', () => {
  it('no star when the RecordContext carries no onToggleFavorite', () => {
    const { header } = renderHeader({});
    expect(stars(header)).toHaveLength(0);
    expect(header.querySelector('button[aria-label="Add to favorites"]')).toBeNull();
  });

  it('no star when the host passes favorite state but no toggle', () => {
    const { header } = renderHeader({ isFavorite: true });
    expect(stars(header)).toHaveLength(0);
    expect(header.querySelector('button[aria-label="Remove from favorites"]')).toBeNull();
  });

  it('CONTROL: a context toggle draws the star, and pressing it calls the host once', () => {
    const onToggleFavorite = vi.fn();
    const { header } = renderHeader({ isFavorite: false, onToggleFavorite });
    const [star, ...rest] = stars(header);
    expect(rest).toHaveLength(0);
    expect([star.getAttribute('aria-label'), star.getAttribute('aria-pressed')]).toEqual([
      'Add to favorites',
      'false',
    ]);
    fireEvent.click(star);
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
  });

  it('the star keeps a 44px tap target on a phone, as the copy-id button beside it does (objectstack#36246)', () => {
    const { header } = renderHeader({ isFavorite: false, onToggleFavorite: () => {} });
    const [star] = stars(header);
    const copyId = header.querySelector('button[aria-label="Copy record ID"]')!;
    for (const cls of ['min-h-[44px]', 'min-w-[44px]', 'sm:min-h-0', 'sm:min-w-0']) {
      // CONTROL: the copy-id button carries the same phone target.
      expect(copyId.classList.contains(cls), `copy-id ${cls}`).toBe(true);
      expect(star.classList.contains(cls), `star ${cls}`).toBe(true);
    }
  });

  it('CONTROL: the star mirrors the host state', () => {
    const { header } = renderHeader({ isFavorite: true, onToggleFavorite: () => {} });
    const [star] = stars(header);
    expect([star?.getAttribute('aria-label'), star?.getAttribute('aria-pressed')]).toEqual([
      'Remove from favorites',
      'true',
    ]);
  });

});

describe('page:header: an authored showStar changes nothing — the host toggle is the one switch (objectui#12627)', () => {
  // `@objectstack/spec` 18 retires `PageHeaderProps.showStar`
  // (objectstack#23650). The renderer stopped reading it ahead of that bump, so
  // the star follows `onToggleFavorite` alone in both carriers.
  const AUTHORED_FALSE: Array<[string, Record<string, unknown>]> = [
    ['on the node', { type: 'page:header', showStar: false }],
    ['under properties', { type: 'page:header', properties: { showStar: false } }],
  ];

  it.each(AUTHORED_FALSE)('showStar: false %s still draws the star where the host wires a toggle', (_where, node) => {
    const onToggleFavorite = vi.fn();
    const { header } = renderHeader({ isFavorite: false, onToggleFavorite }, node);
    const [star, ...rest] = stars(header);
    expect(rest).toHaveLength(0);
    expect(star?.getAttribute('aria-label')).toBe('Add to favorites');
    fireEvent.click(star);
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['on the node', { type: 'page:header', showStar: true }],
    ['under properties', { type: 'page:header', properties: { showStar: true } }],
  ] as Array<[string, Record<string, unknown>]>)(
    'showStar: true %s draws no star where the host wires no toggle',
    (_where, node) => {
      const { header } = renderHeader({ isFavorite: true }, node);
      expect(stars(header)).toHaveLength(0);
    },
  );

  it('the page:header registration publishes no showStar input', () => {
    const inputs = (ComponentRegistry.getConfig('page:header')?.inputs ?? []).map((input) => input.name);
    // Non-vacuous: the sibling chip switch is still published.
    expect(inputs).toContain('showCopyId');
    expect(inputs).not.toContain('showStar');
  });
});

describe('page:header: a record starred in another app offers that app instead of toggling (objectstack#39945)', () => {
  function elsewhereHost() {
    return {
      isFavorite: true,
      onToggleFavorite: vi.fn(),
      favoriteElsewhere: { appLabel: 'CRM', onOpen: vi.fn(), onRemove: vi.fn() },
    };
  }

  it('the star is lit and named for the owning app, and is no toggle', () => {
    const { header } = renderHeader(elsewhereHost());
    expect(stars(header)).toHaveLength(0);
    const star = header.querySelector<HTMLButtonElement>('button[data-favorite-elsewhere]');
    expect(star?.getAttribute('aria-label')).toBe('Starred in CRM');
    expect(star?.querySelector('svg')?.classList.contains('fill-yellow-400')).toBe(true);
  });

  it('its press opens 「Starred in X」 with Open in X, which leaves for X and toggles nothing', async () => {
    const host = elsewhereHost();
    const { header } = renderHeader(host);
    fireEvent.click(header.querySelector('button[data-favorite-elsewhere]')!);
    expect((await screen.findByTestId('favorite-elsewhere-popover')).textContent).toContain('Starred in CRM');
    const open = screen.getByTestId('favorite-elsewhere-open');
    expect(open.textContent).toBe('Open in CRM');
    fireEvent.click(open);
    expect(host.favoriteElsewhere.onOpen).toHaveBeenCalledTimes(1);
    expect(host.favoriteElsewhere.onRemove).not.toHaveBeenCalled();
    expect(host.onToggleFavorite).not.toHaveBeenCalled();
  });

  it('Remove from favorites removes the one favorite and toggles nothing', async () => {
    const host = elsewhereHost();
    const { header } = renderHeader(host);
    fireEvent.click(header.querySelector('button[data-favorite-elsewhere]')!);
    fireEvent.click(await screen.findByTestId('favorite-elsewhere-remove'));
    expect(host.favoriteElsewhere.onRemove).toHaveBeenCalledTimes(1);
    expect(host.onToggleFavorite).not.toHaveBeenCalled();
  });

  it('CONTROL: a null reading draws the plain toggle', () => {
    const onToggleFavorite = vi.fn();
    const { header } = renderHeader({ isFavorite: true, onToggleFavorite, favoriteElsewhere: null });
    const [star] = stars(header);
    expect(star?.getAttribute('aria-label')).toBe('Remove from favorites');
    expect(header.querySelector('button[data-favorite-elsewhere]')).toBeNull();
    fireEvent.click(star);
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
  });
});
