/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectui#7256 — `/`'s landing and the chrome's Home affordances must never
 * name two different homes.
 *
 * ## Why this file exists at all
 *
 * The landing order (objectstack#39872: `isDefault`, `default_on`, the last
 * app, the workbench, the first product app, `/home`) has two readers by
 * construction:
 *
 *   - `resolveLandingPath` here, which `/` and `/home` redirect by;
 *   - `resolveHomePath` in `@object-ui/app-shell`, which the top-bar logo and
 *     every "Home" row read through `useHomePath()`.
 *
 * Collapsing them into one import is not available: this module's routing tests
 * (`RootLandingRedirect.route.test.tsx`, `SetupRoute.test.tsx`) replace
 * `@object-ui/app-shell` wholesale with a chrome-free hand-rolled mock, so an
 * import would put the FIXTURE under test instead of the shipped function.
 * A behavioural matrix is the honest substitute, and it is strictly stronger
 * than a source scan: it compares the two shipped answers.
 *
 * The defect it guards is measured. cloud's control plane lands a signed-in
 * customer on `/apps/cloud_control` (its Welcome page), while the logo said
 * `/home` — the environment launcher, whose "Build an app" / "Start from a
 * template" cards act on an environment the control plane does not have, and
 * whose "Your apps" tiles are the control plane's own internal management apps.
 */
import { describe, it, expect } from 'vitest';
import { HOME_LAUNCHER_PATH, resolveDeclaredHomePath, resolveHomePath } from '@object-ui/app-shell';
import type { LandingPreference } from '@object-ui/app-shell';
import { resolveLandingPath } from './RootLandingRedirect';

const SETUP = { name: 'setup', _packageId: 'com.objectstack.setup' };

/** Lists a real deployment can present, declared and undeclared alike. */
const LISTS: ReadonlyArray<{ label: string; apps: any[] }> = [
  { label: 'control plane (cloud_control declares, Account beside it)', apps: [{ name: 'cloud_control', isDefault: true }, { name: 'account' }] },
  { label: 'control plane, declaration listed second', apps: [{ name: 'account' }, { name: 'cloud_control', isDefault: true }] },
  { label: 'declared app alongside Setup', apps: [{ name: 'crm', isDefault: true }, SETUP] },
  { label: 'declared app that is hidden from the launcher', apps: [{ name: 'crm', isDefault: true, hidden: true }, { name: 'ops' }, SETUP] },
  { label: 'ordinary multi-app environment, nothing declared', apps: [{ name: 'crm' }, { name: 'ops' }, SETUP] },
  { label: 'one product app + Setup, nothing declared', apps: [{ name: 'crm' }, SETUP] },
  { label: 'Setup only — a fresh environment', apps: [SETUP] },
  { label: 'declared packaged app (objectstack-ai/objectstack#26183)', apps: [{ name: 'clm', _packageId: 'app.objectstack.hotclm', isDefault: true }, SETUP] },
  { label: 'declared second app of a two-app package', apps: [{ name: 'crm', _packageId: 'com.acme.suite' }, { name: 'ops', _packageId: 'com.acme.suite', isDefault: true }, SETUP] },
  { label: 'empty list', apps: [] },
];

describe('objectui#7256 — one declaration, one home', () => {
  it.each(LISTS)('$label: a declaration decides BOTH answers', ({ apps }) => {
    const declared = resolveDeclaredHomePath(apps);
    if (declared === null) return; // covered by the undeclared case below
    expect(resolveLandingPath(apps)).toBe(declared);
  });

  it.each(LISTS)('$label: no declaration leaves `/` free to apply its own rules', ({ apps }) => {
    if (resolveDeclaredHomePath(apps) !== null) return;
    // Whatever `/` picks here (the launcher, or a lone product app) is its own
    // policy — the only thing this file forbids is a declared-looking answer
    // appearing on one side and not the other.
    const landing = resolveLandingPath(apps);
    expect(typeof landing).toBe('string');
    expect(landing.startsWith('/')).toBe(true);
  });

  it('DRIFT CANARY: a second isDefault app moves both answers together', () => {
    // If either side ever changed which declaration wins (first vs last), this
    // is where the two would silently disagree.
    const apps = [{ name: 'alpha', isDefault: true }, { name: 'beta', isDefault: true }];
    expect(resolveDeclaredHomePath(apps)).toBe('/apps/alpha');
    expect(resolveLandingPath(apps)).toBe('/apps/alpha');
  });

  it('DRIFT CANARY: both land on the package id, the address the sidebar builds (objectstack-ai/objectstack#26183)', () => {
    const apps = [{ name: 'clm', _packageId: 'app.objectstack.hotclm', isDefault: true }, SETUP];
    expect(resolveDeclaredHomePath(apps)).toBe('/apps/app.objectstack.hotclm');
    expect(resolveLandingPath(apps)).toBe('/apps/app.objectstack.hotclm');
  });

  it('DRIFT CANARY: a package id another app answers to is not this app\'s address', () => {
    const apps = [
      { name: 'crm', _packageId: 'com.acme.suite' },
      { name: 'ops', _packageId: 'com.acme.suite', isDefault: true },
    ];
    expect(resolveDeclaredHomePath(apps)).toBe('/apps/ops');
    expect(resolveLandingPath(apps)).toBe('/apps/ops');
  });

  it('DRIFT CANARY: a nameless declaration is a declaration to neither', () => {
    const apps = [{ isDefault: true }, { name: 'crm' }, SETUP];
    expect(resolveDeclaredHomePath(apps)).toBeNull();
    expect(resolveLandingPath(apps)).toBe(resolveHomePath(apps, null));
  });
});

// objectstack#39872 — `/`, `/home` and the chrome's Home read one order at
// every width. Two readers, held equal across every list above, every kind of
// record and every kind of tab map.
describe('objectstack#39872 — the landing and the Home are one answer', () => {
  const STUDIO = { name: 'studio', _packageId: 'com.objectstack.studio' };
  const WORKBENCH = { name: 'workbench', _packageId: 'com.objectstack.workbench' };
  const ALL_LISTS = [
    ...LISTS,
    ...LISTS.map(({ label, apps }) => ({ label: `${label}, with the workbench`, apps: [...apps, WORKBENCH] })),
    { label: 'Setup and Studio only — a fresh environment for an administrator', apps: [SETUP, STUDIO] },
    { label: 'a fresh environment with the workbench', apps: [SETUP, STUDIO, WORKBENCH] },
    { label: 'a hidden workbench record', apps: [{ ...WORKBENCH, hidden: true }, SETUP, { name: 'sales' }] },
    { label: 'two packages with an app of one name (objectstack#43614)', apps: [{ name: 'crm', _packageId: 'com.vendor.a' }, { name: 'crm', _packageId: 'com.vendor.b' }, WORKBENCH] },
    { label: 'the same, the first of them hidden', apps: [{ name: 'crm', _packageId: 'com.vendor.a', hidden: true }, { name: 'crm', _packageId: 'com.vendor.b' }, WORKBENCH] },
    { label: 'a packaged and a package-less app of one name', apps: [{ name: 'crm', _packageId: 'com.vendor.a' }, { name: 'crm' }, WORKBENCH] },
    { label: 'a package whose second app shares a name', apps: [{ name: 'ops', _packageId: 'com.vendor.a' }, { name: 'crm', _packageId: 'com.vendor.b' }, { name: 'crm', _packageId: 'com.vendor.a' }] },
    { label: 'a workbench an override switched off', apps: [SETUP, { name: 'workbench', _packageId: 'com.objectstack.workbench', active: false }, { name: 'sales' }] },
    { label: 'built-ins listed first, then products', apps: [SETUP, STUDIO, { name: 'hidden_app', hidden: true }, { name: 'off', active: false }, { name: 'sales' }] },
  ];
  const RECORDS = [null, undefined, 'crm', 'ops', 'setup', 'workbench', 'cloud_control', 'removed', 'hidden_app', 'off', 'com.vendor.a', 'com.vendor.b'];
  const TABS: Array<Record<string, string> | null | undefined> = [undefined, null, {}, { ops: 'default_on' }, { crm: 'default_on', ops: 'visible' }, { hidden_app: 'default_on' }, { sales: 'default_off' }];

  // objectstack#39887 — the person's landing choice is part of the order both
  // readers apply: no choice, either value, and a value neither writes.
  // A stored word neither writes reaches the readers only through a broken
  // row, and both must treat it as "no choice".
  const CHOICES: readonly (LandingPreference | null | undefined)[] = [
    undefined,
    null,
    'workbench',
    'last_app',
    'home' as unknown as LandingPreference,
  ];

  it.each(ALL_LISTS)('$label: every record, tab map and landing choice lands both on the same path', ({ apps }) => {
    for (const lastApp of RECORDS) {
      for (const tabs of TABS) {
        for (const landing of CHOICES) {
          expect(resolveHomePath(apps, lastApp, tabs, landing)).toBe(resolveLandingPath(apps, lastApp, tabs, landing));
          // A permission set hides the workbench: it is in the whole list only (objectstack#46560).
          const every = [...apps, WORKBENCH];
          expect(resolveHomePath(apps, lastApp, tabs, landing, every)).toBe(
            resolveLandingPath(apps, lastApp, tabs, landing, every),
          );
        }
      }
    }
  });

  it('objectstack#43614: a last-app record names one of two same-named apps to both readers', () => {
    const apps = [{ name: 'crm', _packageId: 'com.vendor.a' }, { name: 'crm', _packageId: 'com.vendor.b' }, WORKBENCH];
    for (const read of [resolveHomePath, resolveLandingPath]) {
      expect(read(apps, 'com.vendor.b')).toBe('/apps/com.vendor.b');
      expect(read(apps, 'com.vendor.a')).toBe('/apps/com.vendor.a');
      expect(read(apps, 'crm')).toBe('/apps/com.vendor.a');
    }
  });

  it('objectstack#39887: both readers honour each landing choice the same way', () => {
    const apps = [SETUP, { name: 'crm' }, WORKBENCH];
    for (const read of [resolveHomePath, resolveLandingPath]) {
      // "the workbench": ahead of the last app.
      expect(read(apps, 'crm', null, 'workbench')).toBe('/apps/com.objectstack.workbench');
      // "the app I used last", and no choice: the last app, then the workbench.
      expect(read(apps, 'crm', null, 'last_app')).toBe('/apps/crm');
      expect(read(apps, 'crm', null, null)).toBe('/apps/crm');
      expect(read(apps, null, null, 'last_app')).toBe('/apps/com.objectstack.workbench');
      // isDefault and default_on still come first.
      expect(read([...apps, { name: 'ops', isDefault: true }], 'crm', null, 'workbench')).toBe('/apps/ops');
      expect(read(apps, 'crm', { crm: 'default_on' }, 'workbench')).toBe('/apps/crm');
      // A workbench the member is not served cannot be honoured: the last app follows.
      expect(read([SETUP, { name: 'crm' }, { name: 'ops' }], 'ops', null, 'workbench')).toBe('/apps/ops');
    }
  });

  // A permission set that hides an app — the workbench included — is applied
  // ONCE, by app-shell's `useServedApps`, before either reader is called;
  // `RootLandingRedirect.route.test.tsx` and `useHomePath.servedAnswer-36732
  // .test.tsx` hold that wiring. What this matrix holds is the rest: on the
  // narrowed list both readers skip the hidden app the same way.
  it('a set-hidden workbench: both readers land in the first app the member can see', () => {
    const declared = [SETUP, { name: 'crm' }, { name: 'ops' }, WORKBENCH];
    const served = declared.filter((a) => a.name !== 'workbench');
    expect(resolveHomePath(served, null)).toBe('/apps/crm');
    expect(resolveLandingPath(served, null)).toBe('/apps/crm');
    // …and the narrowing is what moved them: unnarrowed, both open the workbench.
    expect(resolveHomePath(declared, null)).toBe('/apps/com.objectstack.workbench');
    expect(resolveLandingPath(declared, null)).toBe('/apps/com.objectstack.workbench');
  });

  it('a set-hidden last app: both readers skip it on the served list', () => {
    const declared = [{ name: 'crm' }, { name: 'ops' }, SETUP, WORKBENCH];
    const served = declared.filter((a) => a.name !== 'crm');
    expect(resolveHomePath(served, 'crm')).toBe('/apps/com.objectstack.workbench');
    expect(resolveLandingPath(served, 'crm')).toBe('/apps/com.objectstack.workbench');
  });

  it('with no workbench and no product app both fall back to the no-apps page at /home', () => {
    expect(resolveHomePath([SETUP, STUDIO], null)).toBe(HOME_LAUNCHER_PATH);
    expect(resolveLandingPath([SETUP, STUDIO], null)).toBe(HOME_LAUNCHER_PATH);
  });
});
