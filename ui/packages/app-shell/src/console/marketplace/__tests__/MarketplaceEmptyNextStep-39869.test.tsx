// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39869 item 5 — an empty catalog offers a way on.
 *
 * Under 「No apps have been approved for the marketplace yet.」 the page offers
 * 「New blank app」, the build door of the 「Add app」 list, to the viewers that
 * list admits, at the path that list names. Real subjects: the component and
 * the real `useAddAppEntries` / `useMayAddApp`; the admin status, the
 * authoring capability, the runtime's feature flags and the package door's
 * path are stubbed.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { en } from '@object-ui/i18n/locales';

const navigate = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

let admin = true;
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: admin, isResolved: true }),
}));
let canAuthor = true;
vi.mock('../../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => canAuthor }));
// `open`: the console's in-place New Package dialog, where the shell mounts
// one (`NewPackageDialogHost`); absent, the door navigates.
let openInPlace: (() => void) | undefined;
vi.mock('../../../hooks/useNewPackageDoorPath', () => ({
  useNewPackageDoorPath: () => '/apps/setup/component/developer/packages?face=admin&new=package',
  useNewPackageDoor: () => ({ to: '/apps/setup/component/developer/packages?face=admin&new=package', open: openInPlace }),
}));
let aiStudio = true;
vi.mock('../../../runtime-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isAiStudioEnabled: () => aiStudio,
  isMarketplaceEnabled: () => true,
}));

import { MarketplaceEmptyNextStep } from '../MarketplaceEmptyNextStep';
import { MarketplaceNamespaceGate } from '../MarketplaceNamespaceGate';

const EN = { defaultLanguage: 'en', detectBrowserLanguage: false } as const;

function renderStep() {
  return render(
    <I18nProvider config={EN} persistLanguage={false}>
      <MarketplaceNamespaceGate>
        <MarketplaceEmptyNextStep />
      </MarketplaceNamespaceGate>
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  admin = true;
  canAuthor = true;
  aiStudio = true;
  openInPlace = undefined;
  navigate.mockReset();
});

describe('MarketplaceEmptyNextStep (objectstack#39869 item 5)', () => {
  it('an administrator who may author: the next-step line and 「New blank app」 opening the 「Add app」 list path', async () => {
    renderStep();
    const step = await screen.findByTestId('marketplace-empty-next-step');
    expect(step).toHaveTextContent(en.marketplace.emptyNextStep);
    const build = screen.getByTestId('marketplace-empty-build');
    expect(build).toHaveTextContent('New blank app');
    fireEvent.click(build);
    expect(navigate).toHaveBeenCalledWith('/apps/setup/component/developer/packages?face=admin&new=package');
  });

  it('opens the New Package dialog in place, without leaving the page, where the shell offers one', async () => {
    openInPlace = vi.fn();
    renderStep();
    fireEvent.click(await screen.findByTestId('marketplace-empty-build'));
    expect(openInPlace).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('CONTROL: a member is offered nothing', async () => {
    admin = false;
    renderStep();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('marketplace-empty-next-step')).toBeNull();
  });

  it('CONTROL: an administrator without the authoring capability is offered nothing', async () => {
    canAuthor = false;
    renderStep();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('marketplace-empty-next-step')).toBeNull();
  });

  it('CONTROL: a runtime with no metadata authoring has no build door, so nothing is offered', async () => {
    aiStudio = false;
    renderStep();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('marketplace-empty-next-step')).toBeNull();
  });
});
