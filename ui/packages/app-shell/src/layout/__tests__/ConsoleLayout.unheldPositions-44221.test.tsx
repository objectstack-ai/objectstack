// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44221 — where the shell mounts the notice for an app's positions
 * nobody holds: in the banners box, for an app that names its package, and
 * only for a caller whose grants admit writing an assignment row. The notice
 * is stubbed; its own suite pins what it reads and draws.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const grants = { assign: true };
const asked: unknown[][] = [];
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({
    can: (...args: unknown[]) => {
      asked.push(args);
      return grants.assign;
    },
  }),
}));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: 'en',
  }),
}));
vi.mock('../../hooks/useAiSurface', () => ({ useAiSurfaceEnabled: () => ({ enabled: false, isLoading: false }) }));
vi.mock('../UnifiedSidebar', () => ({ UnifiedSidebar: () => null }));
vi.mock('../AppHeader', () => ({ AppHeader: () => null }));
vi.mock('../ConsoleNotificationBanners', () => ({ ConsoleNotificationBanners: () => null }));
vi.mock('../../preview/DraftPreviewBar', () => ({ DraftPreviewBar: () => null }));
vi.mock('../../preview/UnpublishedAppBar', () => ({ UnpublishedAppBar: () => null }));
const preview = { value: false };
vi.mock('../../preview/PreviewModeContext', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePreviewDrafts: () => preview.value,
}));
vi.mock('../unheldPositions/UnheldPositionsNotice', () => ({
  UnheldPositionsNotice: (props: { packageId: string; appLabel: string }) => (
    <div data-testid="notice">{`${props.packageId} ${props.appLabel}`}</div>
  ),
}));

// The shell loads these lazily; loading them here keeps that time out of a case.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

import { ConsoleLayout } from '../ConsoleLayout';
import { NavigationProvider } from '../../context/NavigationContext';

const APP = { name: 'erp', label: 'HotERP', active: true, navigation: [], _packageId: 'app.example.erp' };

const mount = (app: Record<string, unknown>) =>
  render(
    <MemoryRouter initialEntries={['/apps/erp']}>
      <NavigationProvider>
        <ConsoleLayout activeAppName="erp" activeApp={app} onAppChange={vi.fn()} objects={[]}>
          <div />
        </ConsoleLayout>
      </NavigationProvider>
    </MemoryRouter>,
  );
/** The notice's chunk has landed, so a shell that mounts it has drawn it. */
const chunkLanded = () =>
  act(async () => {
    await import('../unheldPositions/UnheldPositionsNotice');
  });

afterEach(() => {
  cleanup();
  grants.assign = true;
  preview.value = false;
  asked.length = 0;
});

describe('the unheld-positions notice in the shell', () => {
  it('sits in the banners box, told the app’s package and label', async () => {
    mount(APP);
    const notice = await screen.findByTestId('notice');
    expect(notice).toHaveTextContent('app.example.erp HotERP');
    expect(screen.getByTestId('console-banners')).toContainElement(notice);
    expect(asked).toContainEqual(['sys_user_position', 'create']);
  });

  it('is not mounted for a caller who may not write an assignment, without a package, in preview or before publish', async () => {
    grants.assign = false;
    mount(APP);
    await chunkLanded();
    expect(screen.queryByTestId('notice')).toBeNull();
    cleanup();
    grants.assign = true;
    for (const app of [{ ...APP, _packageId: undefined }, { ...APP, _unpublished: true }]) {
      mount(app);
      await chunkLanded();
      expect(screen.queryByTestId('notice')).toBeNull();
      cleanup();
    }
    preview.value = true;
    mount(APP);
    await chunkLanded();
    expect(screen.queryByTestId('notice')).toBeNull();
  });
});
