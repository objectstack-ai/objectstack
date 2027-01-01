// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47493: the sentences of the line are the lazy `setup-access`
 * namespace's. The line stands while they load and never shows a raw key.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const words = vi.hoisted(() => ({ status: 'ready' as 'ready' | 'loading' | 'failed' }));
vi.mock('@object-ui/i18n/namespaces/setup-access', async (importActual) => ({
  ...(await importActual<typeof import('@object-ui/i18n/namespaces/setup-access')>()),
  useSetupAccessNamespace: () => ({ status: words.status, retry: () => {} }),
}));
vi.mock('@object-ui/permissions', async (importActual) => ({
  ...(await importActual<typeof import('@object-ui/permissions')>()),
  usePermissions: () => ({ isLoaded: true, systemPermissions: ['studio.access'] }),
}));

import { StudioSentenceLine } from './studioCounterpartLine.js';

/** Answers a key with itself, as i18next does for a key it does not hold. */
const t = (key: string) => key;

function mount(status: typeof words.status, address = '/apps/setup/sys_approval_request') {
  words.status = status;
  render(
    <MemoryRouter initialEntries={[address]}>
      <StudioSentenceLine sentence="approvals" type="flow" t={t} data-testid="line" />
    </MemoryRouter>,
  );
  return screen.getByTestId('line');
}

afterEach(cleanup);

describe('the line while its words load', () => {
  it('stands at one line’s height, with no key and no link', () => {
    expect(mount('loading').textContent).toBe('\u00a0');
    expect(screen.queryByTestId('line-link')).toBeNull();
  });

  it('CONTROL: says the sentence and links once they are in', () => {
    expect(mount('ready').textContent).toBe('setupAccess.studioCounterpart.approvals topbar.viewInStudio');
  });

  it('holds the link alone when they cannot be fetched', () => {
    expect(mount('failed').textContent?.trim()).toBe('topbar.viewInStudio');
    expect(screen.getByTestId('line-link')).toHaveAttribute('href', '/studio/~all/metadata/flow');
  });

  it('draws the way back to Studio without waiting for them', () => {
    mount('loading', '/apps/setup/sys_approval_request?studio=%2Fstudio%2F~all%2Fmetadata%2Fflow');
    expect(screen.getByTestId('studio-return')).toHaveAttribute('data-target', '/studio/~all/metadata/flow');
    // An arrow back, named for where it goes: this page was not opened over Studio's.
    expect(screen.getByTestId('studio-return').querySelector('.lucide-arrow-left')).not.toBeNull();
    expect(screen.getByTestId('studio-return')).toHaveAccessibleName('Back to App Studio');
  });
});
