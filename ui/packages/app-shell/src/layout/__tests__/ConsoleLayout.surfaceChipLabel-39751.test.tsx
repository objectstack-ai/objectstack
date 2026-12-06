// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39751 — the chat's page chip reads the label the page in view
 * shows, for a dashboard, a report and a page as for an object, and never the
 * internal `type · name` pair.
 *
 * `ConsoleLayout` reads the page off the address and hands the dock its label
 * (`surfaceArtifactLabel`); the dock's chat pane draws the chip from that
 * label alone (`AiChatPage.surfaceChipLabel-8219`). This file pins the
 * layout's half: which label each kind of page hands over, and that a page
 * whose label is not in hand yet hands none.
 *
 * ## Real subjects
 *
 * `ConsoleLayout` reading the address. The dock is a recorder of the options
 * the layout gives it; the label resolver is a table, standing in for the
 * metadata reads `useNavTargetLabel` makes (its own cases are its own file's).
 */

import '@testing-library/jest-dom/vitest';
// The layout reaches `import('@objectstack/lint')` (the draft bar's publish
// preflight); pay its first load at collection, never inside a clocked case.
import '@objectstack/lint';
// The chat pane reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`;
// load it here so collection pays that transform, not a clocked case.
import '@object-ui/plugin-grid';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/** The options of the layout's last `useConsoleChatDock` call. */
let dockOptions: Record<string, unknown> = {};

vi.mock('../useConsoleChatDock', () => ({
  useConsoleChatDock: (options: Record<string, unknown>) => {
    dockOptions = options;
    return { control: null, rail: null, sheet: null };
  },
}));

/** What the label resolver answers, by `kind:name`; a target not listed is still loading. */
let labels: Record<string, string> = {};

vi.mock('../../hooks/useNavTargetLabel', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavTargetLabel: () => (target: Record<string, string>) => {
    const name = target.dashboardName ?? target.reportName ?? target.pageName ?? target.objectName;
    return labels[`${target.kind}:${name}`];
  },
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: 'en',
  }),
}));

vi.mock('../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: () => ({ enabled: true, isLoading: false }),
}));

// Chrome this card does not touch.
vi.mock('../UnifiedSidebar', () => ({ UnifiedSidebar: () => null }));
vi.mock('../AppHeader', () => ({ AppHeader: () => null }));
vi.mock('../ConsoleNotificationBanners', () => ({ ConsoleNotificationBanners: () => null }));
vi.mock('../../preview/DraftPreviewBar', () => ({ DraftPreviewBar: () => null }));
vi.mock('../../preview/UnpublishedAppBar', () => ({ UnpublishedAppBar: () => null }));

import { ConsoleLayout } from '../ConsoleLayout';
import { NavigationProvider } from '../../context/NavigationContext';

const APP = { name: 'setup', label: 'Setup', active: true, navigation: [] };
const OBJECTS = [{ name: 'crm_account', label: 'Account' }];

function mountAt(path: string, objects: unknown[] = OBJECTS) {
  cleanup();
  dockOptions = {};
  render(
    <MemoryRouter initialEntries={[path]}>
      <NavigationProvider>
        <ConsoleLayout activeAppName="setup" activeApp={APP} onAppChange={vi.fn()} objects={objects as never}>
          <div />
        </ConsoleLayout>
      </NavigationProvider>
    </MemoryRouter>,
  );
  return dockOptions;
}

afterEach(() => {
  cleanup();
  labels = {};
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('the page chip reads the page`s label, never `type · name` (objectstack#39751)', () => {
  it('a dashboard hands over its label', () => {
    labels = { 'dashboard:system_overview': 'System overview' };
    const options = mountAt('/apps/setup/dashboard/system_overview');
    expect(options.surfaceContext).toEqual({ artifact: { type: 'dashboard', name: 'system_overview' } });
    expect(options.surfaceArtifactLabel).toBe('System overview');
  });

  it('a report and a page hand over theirs', () => {
    labels = { 'report:pipeline_by_stage': 'Pipeline by stage', 'page:welcome': 'Welcome' };
    expect(mountAt('/apps/setup/report/pipeline_by_stage').surfaceArtifactLabel).toBe('Pipeline by stage');
    expect(mountAt('/apps/setup/page/welcome').surfaceArtifactLabel).toBe('Welcome');
  });

  it('an object still hands over its own label', () => {
    expect(mountAt('/apps/setup/crm_account').surfaceArtifactLabel).toBe('Account');
  });

  it('a page whose label is not in hand yet hands over none, so the chip waits', () => {
    // Nothing resolves: the dashboard's read is on the wire, the object list empty.
    expect(mountAt('/apps/setup/dashboard/system_overview').surfaceArtifactLabel).toBeUndefined();
    expect(mountAt('/apps/setup/crm_account', []).surfaceArtifactLabel).toBeUndefined();
  });
});
