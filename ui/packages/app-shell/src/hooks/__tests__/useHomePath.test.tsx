/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectui#7256 — `useHomePath()`, the target the console chrome's Home
 * affordances point at (top-bar logo, sidebar Home row, mobile sidebar Home
 * row, app-switcher Home entry).
 *
 * The measured defect: cloud's control plane lands a signed-in customer on
 * `/apps/cloud_control` (→ its Welcome page, declared by `isDefault` + nav
 * order), while the top bar's logo said `/home` — the environment launcher,
 * whose "Build an app" / "Start from a template" cards act on an environment
 * the control plane does not have, and whose "Your apps" tiles are the control
 * plane's own internal management apps ("Cloud", "Account"). Same product, two
 * homes, two voices.
 *
 * These assert the hook's ANSWER. That the four chrome sites actually consume
 * it is pinned by `homeAffordancesFollowDeclaration-7256.test.ts`, and that `/`
 * resolves to the same place by
 * `apps/console/src/components/landingHomeParity-7256.test.ts`. None of the
 * three replaces another.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const metadata = vi.hoisted(() => ({ apps: undefined as unknown }));
/** objectstack#36732 — the width and the person's last app. */
const viewer = vi.hoisted(() => ({ phone: false, lastApp: null as string | null, hidden: [] as string[], settled: true }));

vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: metadata.apps }),
}));
vi.mock('../usePhoneViewport', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePhoneViewport: () => viewer.phone,
}));
vi.mock('../../context/LastAppProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useLastApp: () => ({ lastApp: viewer.lastApp, settled: true, rememberApp: () => {} }),
}));

// The member's `/me/apps` answer: the app names a permission set hides, and
// whether that answer is held. The real provider is pinned in
// `useHomePath.servedAnswer-36732.test.tsx`.
vi.mock('../useLauncherApps', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServedApps: (apps: Array<{ name?: string }>) => apps.filter((app) => !viewer.hidden.includes(app?.name ?? '')),
  useServedAppsSettled: () => viewer.settled,
}));

const { useHomePath } = await import('../useHomePath');

const WORKBENCH = { name: 'workbench', _packageId: 'com.objectstack.workbench' };

beforeEach(() => {
  metadata.apps = undefined;
  viewer.phone = false;
  viewer.lastApp = null;
  viewer.hidden = [];
  viewer.settled = true;
});

describe('useHomePath', () => {
  it('follows the DECLARED landing on the control plane', () => {
    metadata.apps = [
      { name: 'cloud_control', label: 'Cloud', isDefault: true },
      { name: 'account', label: 'Account' },
    ];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/cloud_control');
  });

  it('objectstack#39872 — the declared landing beats the last-used app', () => {
    viewer.lastApp = 'crm';
    metadata.apps = [{ name: 'crm' }, { name: 'cloud_control', isDefault: true }];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/cloud_control');
  });

  it('objectstack#39872 — the last-used app beats the workbench', () => {
    viewer.lastApp = 'crm';
    metadata.apps = [{ name: 'crm' }, WORKBENCH];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/crm');
  });

  it('objectstack#39872 — no record: the workbench', () => {
    metadata.apps = [{ name: 'setup' }, { name: 'crm' }, WORKBENCH];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/com.objectstack.workbench');
  });

  it('a phone names the declared landing, else `/home`, which resolves the same order', () => {
    viewer.phone = true;
    viewer.lastApp = 'crm';
    metadata.apps = [{ name: 'crm' }, { name: 'setup' }, WORKBENCH];
    expect(renderHook(() => useHomePath()).result.current).toBe('/home');
    metadata.apps = [{ name: 'crm' }, { name: 'cloud_control', isDefault: true }];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/cloud_control');
  });

  it('objectstack#39872 — a workbench a permission set hides is skipped: the first product app', () => {
    viewer.hidden = ['workbench'];
    metadata.apps = [{ name: 'setup' }, WORKBENCH, { name: 'sales' }];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/sales');
  });

  it('objectstack#36732 — no record, no declaration and no workbench: the first product app', () => {
    metadata.apps = [{ name: 'setup' }, { name: 'crm' }];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/crm');
  });

  it('objectstack#36732 — a desktop with no product app keeps /home, the no-apps page', () => {
    metadata.apps = [{ name: 'setup' }];
    expect(renderHook(() => useHomePath()).result.current).toBe('/home');
  });

  it('answers the launcher while the app list is still in flight', () => {
    // A LINK target, not a redirect: an in-flight answer costs nothing because
    // the href settles long before a boot-time click. `/`'s resolver is the one
    // that must refuse to conclude from an unresolved list (objectui#4233) —
    // fossilizing a wrong answer into history is a redirect-only hazard.
    metadata.apps = undefined;
    expect(renderHook(() => useHomePath()).result.current).toBe('/home');
    metadata.apps = [];
    expect(renderHook(() => useHomePath()).result.current).toBe('/home');
  });

  it('re-answers when the declaration arrives', () => {
    metadata.apps = [];
    const { result, rerender } = renderHook(() => useHomePath());
    expect(result.current).toBe('/home');

    metadata.apps = [{ name: 'cloud_control', isDefault: true }];
    rerender();
    expect(result.current).toBe('/apps/cloud_control');
  });

  it('objectstack#36732 — a desktop with no held /me/apps answer names /home, which waits for it', () => {
    viewer.settled = false;
    viewer.lastApp = 'crm';
    metadata.apps = [{ name: 'crm' }, { name: 'cloud_control', isDefault: true }];
    expect(renderHook(() => useHomePath()).result.current).toBe('/home');
  });

  it('objectstack#36732 — a phone does not wait on the /me/apps answer', () => {
    viewer.settled = false;
    viewer.phone = true;
    metadata.apps = [{ name: 'crm' }, { name: 'cloud_control', isDefault: true }];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/cloud_control');
  });

  it('objectstack#36732 — a desktop never goes to an app a permission set hides', () => {
    viewer.lastApp = 'hr';
    viewer.hidden = ['hr'];
    metadata.apps = [{ name: 'hr' }, { name: 'sales' }];
    expect(renderHook(() => useHomePath()).result.current).toBe('/apps/sales');
  });
});
