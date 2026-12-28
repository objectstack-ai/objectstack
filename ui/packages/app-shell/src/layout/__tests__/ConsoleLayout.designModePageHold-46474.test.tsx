// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46474 — while an app is in Design mode, the console shell lets no
 * page of it upload a picked file, holds a page that is code whole, and a block
 * that writes with a call of its own holds itself; each says why, and each
 * works as before once the mode is left.
 *
 * Real subjects: `ConsoleLayout` with its real design-mode controller, the
 * `RouteFader` the console draws its pages in, the real file and image fields
 * and the real `HeldInPreview`. The chrome is stubbed, as
 * in `ConsoleLayout.designModeActions-46438.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
// First loads of the source's dynamic imports, paid at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-grid';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { PreviewModeProvider } from '@object-ui/react';
import { FileField, ImageField, UploadProvider } from '@object-ui/fields';

vi.mock('../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: () => ({ enabled: false, isLoading: false }),
}));
vi.mock('../UnifiedSidebar', () => ({ UnifiedSidebar: () => <nav /> }));
vi.mock('../AppHeader', () => ({ AppHeader: () => null }));
vi.mock('../ConsoleNotificationBanners', () => ({ ConsoleNotificationBanners: () => null }));
vi.mock('../../preview/DraftPreviewBar', () => ({ DraftPreviewBar: () => null }));
vi.mock('../../preview/UnpublishedAppBar', () => ({ UnpublishedAppBar: () => null }));

import { ConsoleLayout } from '../ConsoleLayout';
import { RouteFader } from '../../chrome/RouteFader';
import { NavigationProvider } from '../../context/NavigationContext';
import { useDesignMode } from '../designMode';
import { isCodePagePath } from '../consoleRoutePaths';
import { HeldInPreview } from '../../console/blocks/HeldInPreview';

const APP = { name: 'crm', label: 'CRM', active: true, navigation: [] };
const HELD = 'Nothing here can be changed in Design mode.';
const uploaded = vi.fn(async (file: File | Blob) => ({
  url: '/f/1', name: (file as File).name, size: file.size, mimeType: file.type, meta: { fileId: 'file_1' },
}));

function Mode() {
  const mode = useDesignMode();
  return (
    <>
      <button type="button" onClick={() => mode?.enter()}>enter</button>
      <button type="button" onClick={() => mode?.cancel()}>leave</button>
    </>
  );
}

function mountConsole(path: string, page: React.ReactNode, language = 'en') {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: language, detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter initialEntries={[path]}>
        <NavigationProvider>
          <UploadProvider adapter={{ name: 'store', upload: uploaded }}>
            <ConsoleLayout activeAppName="crm" activeApp={APP} onAppChange={vi.fn()} objects={[]}>
              <Mode />
              <RouteFader className="h-full">{page}</RouteFader>
            </ConsoleLayout>
          </UploadProvider>
        </NavigationProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
}
const press = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)); });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true, writable: true });
});

describe.each([
  ['file', FileField],
  ['image', ImageField],
])('a file picked in a %s field of an open form (objectstack#46474)', (type, Field) => {
  it('is not uploaded in Design mode and the field says why; it is once the mode is left', async () => {
    const changed = vi.fn();
    const field = { name: 'f', label: 'F', type } as never;
    mountConsole('/apps/crm/crm_lead/new', <Field field={field} value={null as never} onChange={changed} />);
    const pick = () => act(async () => {
      const input = document.querySelector('input[type="file"]')!;
      fireEvent.change(input, { target: { files: [new File(['x'], 'plan.png', { type: 'image/png' })] } });
    });

    await press('enter');
    await pick();
    expect(await screen.findByText(/plan\.png.*Records can’t be changed in Design mode\./)).toBeInTheDocument();
    expect(uploaded).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();

    await press('leave');
    await pick();
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(uploaded).toHaveBeenCalledTimes(1);
  });
});

describe('a page that is code (objectstack#46474)', () => {
  const Page = () => <input aria-label="question" defaultValue="" />;

  it('is held whole in Design mode under one sentence, and keeps what was typed in it', async () => {
    mountConsole('/apps/crm/component/ai/chat', <Page />);
    const box = screen.getByLabelText('question') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'How many' } });
    expect(box.closest('[inert]')).toBeNull();
    expect(screen.queryByText(HELD)).toBeNull();

    await press('enter');
    expect(screen.getByText(HELD)).toBeVisible();
    // Above the route slot, whose scrolling inset stays live over a held page.
    expect(screen.getByTestId('console-banners')).toContainElement(screen.getByText(HELD));
    expect(screen.getByTestId('console-route').closest('[inert]')).toBeNull();
    expect(screen.getByLabelText('question')).toBe(box);
    expect(box.closest('[inert]')).not.toBeNull();

    await press('leave');
    expect(screen.getByLabelText('question')).toBe(box);
    expect(box.value).toBe('How many');
    expect(box.closest('[inert]')).toBeNull();
    expect(screen.queryByText(HELD)).toBeNull();
  });

  it('CONTROL: a page the mode designs is not', async () => {
    mountConsole('/apps/crm/dashboard/sales', <Page />);
    await press('enter');
    expect(screen.getByLabelText('question').closest('[inert]')).toBeNull();
    expect(screen.queryByText(HELD)).toBeNull();
  });

  it.each([
    ['/apps/crm/component/ai/chat', true],
    ['/apps/crm/component/forms/public-forms/x', true],
    ['/apps/crm/system/approvals', true],
    ['/apps/crm/system/approvals/', true],
    ['/apps/crm/system/ai-approvals', true],
    // objectstack#46519 — the shell's own pages that save, and the two that do not.
    ['/apps/crm/system/settings/branding', true],
    ['/apps/crm/system/apps', true],
    ['/apps/crm/system/profile', true],
    ['/apps/crm/system/marketplace', true],
    ['/apps/crm/system/marketplace/pkg_1', true],
    ['/apps/crm/developer/api-console', true],
    ['/apps/crm/developer/flow-runs', true],
    ['/apps/crm/developer/integrations', true],
    ['/apps/crm/create-app', true],
    ['/apps/crm/edit-app/crm', true],
    ['/apps/crm/metadata/datasource', true],
    ['/apps/crm/metadata/datasource/main/history', true],
    ['/apps/crm/system/settings', false],
    ['/apps/crm/system/audit-log', false],
    ['/apps/crm/metadata/object', false],
    ['/apps/crm/crm_lead/view/create-app', false],
    ['/apps/crm/page/edit-app', false],
    ['/apps/crm/docs/guide', false],
    ['/apps/crm/page/component', false],
    ['/apps/crm/inbox/approvals', false],
    ['/apps/crm/crm_lead/record/component', false],
    // An object may be named `component`; the router gives it these pages.
    ['/apps/crm/component', false],
    ['/apps/crm/component/new', false],
    ['/apps/crm/component/data', false],
    ['/apps/crm/component/view/all', false],
    ['/apps/crm/component/record/r1', false],
    ['/apps/crm/component/record/r1/edit', false],
  ])('%s: %s', (path, code) => {
    expect(isCodePagePath(path)).toBe(code);
  });
});

describe('a block that writes with a call of its own (objectstack#46474)', () => {
  it('is held in Design mode and says so in the reader\'s language', async () => {
    mountConsole('/apps/crm/page/home', <HeldInPreview><button type="button">connect</button></HeldInPreview>, 'zh-Hans');
    expect(screen.getByText('connect').closest('[inert]')).toBeNull();
    await press('enter');
    expect(screen.getByText('connect').closest('[inert]')).not.toBeNull();
    expect(screen.getByText('设计模式下不能在这里做任何更改。')).toBeVisible();
    await press('leave');
    expect(screen.getByText('connect').closest('[inert]')).toBeNull();
  });

  it('is held in a preview as before, without the mode\'s sentence', async () => {
    mountConsole('/apps/crm/page/home', <PreviewModeProvider><HeldInPreview><button type="button">connect</button></HeldInPreview></PreviewModeProvider>);
    await press('enter');
    expect(screen.getByTestId('held-in-preview')).toContainElement(screen.getByText('connect'));
    expect(screen.queryByText(HELD)).toBeNull();
  });
});
