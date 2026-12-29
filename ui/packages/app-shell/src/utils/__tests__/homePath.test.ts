/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectui#7256 — `resolveDeclaredHomePath`, the chrome's reader of the
 * product's declared landing (`app.isDefault`).
 *
 * The defect this policy closes: the console chrome named `/home` literally, so
 * a deployment that declares a landing showed two homes. On cloud's control
 * plane the second one is the environment launcher — "Build an app" / "Start
 * from a template" act on an environment the control plane does not have, and
 * its "Your apps" tiles are the control plane's own internal management apps.
 *
 * `null` (not `/home`) is the "no declaration" answer on purpose: "the product
 * declared nothing" and "go to the launcher" are different facts, and only the
 * caller knows what to try next — `/`'s resolver has a single-visible-app
 * emptiness heuristic, the chrome has nothing. Baking the fallback in here
 * would hand one of them the other's policy.
 *
 * That the `/` resolver agrees with this one on every declared list is pinned
 * by `apps/console/src/components/landingHomeParity-7256.test.ts`.
 */
import { describe, it, expect } from 'vitest';
import { HOME_LAUNCHER_PATH, resolveDeclaredHomePath, resolveHomePath } from '../homePath';

describe('resolveDeclaredHomePath', () => {
  it('answers the declared app root — cloud control plane, the card shape', () => {
    // The control plane's real list: `cloud_control` declares `isDefault`, and
    // its first nav item is the Welcome page — which is what makes
    // `/apps/cloud_control` resolve to the welcome landing.
    expect(
      resolveDeclaredHomePath([
        { name: 'cloud_control', isDefault: true },
        { name: 'account' },
      ]),
    ).toBe('/apps/cloud_control');
  });

  it('names the app ROOT, never a page inside it', () => {
    // `AppContent.resolveLandingRoute()` owns "where does an app open".
    // Naming a page here would fork that policy and drift when nav re-orders.
    const path = resolveDeclaredHomePath([{ name: 'cloud_control', isDefault: true }]);
    expect(path).toBe('/apps/cloud_control');
    expect(path).not.toContain('/page/');
  });

  it('answers null when no app declares a landing — the ordinary environment', () => {
    expect(resolveDeclaredHomePath([{ name: 'crm' }, { name: 'setup' }])).toBeNull();
    expect(resolveDeclaredHomePath([{ name: 'crm', isDefault: false }])).toBeNull();
  });

  it('answers null for empty / absent lists rather than guessing', () => {
    expect(resolveDeclaredHomePath([])).toBeNull();
    expect(resolveDeclaredHomePath(null)).toBeNull();
    expect(resolveDeclaredHomePath(undefined)).toBeNull();
  });

  it('ignores a declaration with no name — an unroutable app is no declaration', () => {
    expect(resolveDeclaredHomePath([{ isDefault: true }, { name: 'crm' }])).toBeNull();
    expect(
      resolveDeclaredHomePath([{ isDefault: true }, { name: 'crm', isDefault: true }]),
    ).toBe('/apps/crm');
  });

  it('takes the first declaration when a deployment declares more than one', () => {
    expect(
      resolveDeclaredHomePath([
        { name: 'first', isDefault: true },
        { name: 'second', isDefault: true },
      ]),
    ).toBe('/apps/first');
  });

  it('reads `isDefault` strictly, so a truthy non-true value is not a declaration', () => {
    // Metadata arrives off the wire; `isDefault: 'false'` (a string) must not
    // route. The `/` resolver has always compared with `=== true`.
    expect(
      resolveDeclaredHomePath([{ name: 'crm', isDefault: 'false' as unknown as boolean }]),
    ).toBeNull();
  });

  it('names the package id, the address the sidebar builds (objectstack-ai/objectstack#26183)', () => {
    expect(
      resolveDeclaredHomePath([{ name: 'clm', _packageId: 'app.objectstack.hotclm', isDefault: true }]),
    ).toBe('/apps/app.objectstack.hotclm');
    // A package id the package's FIRST app answers to is not the second app's
    // address: the name stays its only one.
    expect(
      resolveDeclaredHomePath([
        { name: 'crm', _packageId: 'com.acme.suite' },
        { name: 'ops', _packageId: 'com.acme.suite', isDefault: true },
      ]),
    ).toBe('/apps/ops');
  });

  it('keeps the launcher path spelled once', () => {
    expect(HOME_LAUNCHER_PATH).toBe('/home');
  });
});

// objectstack#39872 — one landing order at every width: the declared default,
// a held set's default_on app, the last app, the workbench, the first product
// app, the no-apps page.
describe('resolveHomePath', () => {
  const SETUP = { name: 'setup', _packageId: 'com.objectstack.setup' };
  const STUDIO = { name: 'studio', _packageId: 'com.objectstack.studio' };
  const WORKBENCH = { name: 'workbench', _packageId: 'com.objectstack.workbench' };
  const CRM = { name: 'crm', _packageId: 'com.acme.crm' };

  it('a new user with nothing earlier lands on the workbench, never Setup', () => {
    expect(resolveHomePath([SETUP, STUDIO, WORKBENCH], null)).toBe('/apps/com.objectstack.workbench');
    expect(resolveHomePath([SETUP, CRM, WORKBENCH], null)).toBe('/apps/com.objectstack.workbench');
  });

  it('the last app beats the workbench — existing users keep landing where they worked', () => {
    expect(resolveHomePath([SETUP, CRM, WORKBENCH], 'crm')).toBe('/apps/com.acme.crm');
    // …and the workbench may be the last app like any other.
    expect(resolveHomePath([SETUP, CRM, WORKBENCH], 'workbench')).toBe('/apps/com.objectstack.workbench');
  });

  it('default_on beats the last app', () => {
    const apps = [SETUP, CRM, { name: 'ops' }, WORKBENCH];
    expect(resolveHomePath(apps, 'crm', { ops: 'default_on' })).toBe('/apps/ops');
  });

  it('the declared default beats default_on and the last app', () => {
    const apps = [SETUP, CRM, { name: 'ops' }, { name: 'portal', isDefault: true }, WORKBENCH];
    expect(resolveHomePath(apps, 'crm', { ops: 'default_on' })).toBe('/apps/portal');
  });

  it('a workbench the member\'s sets hide is absent from the served list: the first product app', () => {
    const served = [SETUP, { name: 'sales' }, CRM]; // workbench hidden by a permission set
    expect(resolveHomePath(served, null)).toBe('/apps/sales');
  });

  it('a hidden or switched-off workbench record is skipped too', () => {
    expect(resolveHomePath([{ ...WORKBENCH, hidden: true }, CRM], null)).toBe('/apps/com.acme.crm');
    expect(resolveHomePath([{ ...WORKBENCH, active: false }, CRM], null)).toBe('/apps/com.objectstack.workbench');
  });

  it('a hidden workbench is the last landing, behind every product app (objectstack#46560)', () => {
    expect(resolveHomePath([{ ...WORKBENCH, hidden: true }, SETUP, CRM], null)).toBe('/apps/com.acme.crm');
    expect(resolveHomePath([{ ...WORKBENCH, hidden: true }, SETUP], null)).toBe('/apps/com.objectstack.workbench');
  });

  it('is matched by package id: an app merely NAMED workbench is a product app', () => {
    expect(resolveHomePath([SETUP, { name: 'workbench' }, CRM], null)).toBe('/apps/workbench');
    expect(resolveHomePath([SETUP, { name: 'home_base', _packageId: 'com.objectstack.workbench' }], null)).toBe(
      '/apps/com.objectstack.workbench',
    );
  });

  it('the last app is the one the record names when two packages share its name (objectstack#43614)', () => {
    const A = { name: 'sales', _packageId: 'com.vendor.a' };
    const B = { name: 'sales', _packageId: 'com.vendor.b' };
    expect(resolveHomePath([A, B, WORKBENCH], 'com.vendor.b')).toBe('/apps/com.vendor.b');
    expect(resolveHomePath([A, B, WORKBENCH], 'com.vendor.a')).toBe('/apps/com.vendor.a');
    // A record written before the name was shared holds the name alone.
    expect(resolveHomePath([A, B, WORKBENCH], 'sales')).toBe('/apps/com.vendor.a');
    expect(resolveHomePath([{ ...A, hidden: true }, B, WORKBENCH], 'sales')).toBe('/apps/com.vendor.b');
    // A record written while it was shared still names its app once it is not.
    expect(resolveHomePath([B, WORKBENCH], 'com.vendor.b')).toBe('/apps/com.vendor.b');
    expect(resolveHomePath([A, { ...B, hidden: true }, WORKBENCH], 'com.vendor.b')).toBe('/apps/com.objectstack.workbench');
  });

  it('a removed, hidden or switched-off last app is no answer', () => {
    const apps = [{ name: 'a' }, { name: 'h', hidden: true }, { name: 'off', active: false }, WORKBENCH];
    expect(resolveHomePath(apps, 'gone')).toBe('/apps/com.objectstack.workbench');
    expect(resolveHomePath(apps, 'h')).toBe('/apps/com.objectstack.workbench');
    expect(resolveHomePath(apps, 'off')).toBe('/apps/com.objectstack.workbench');
  });

  it('a workbench the member\'s sets hide is still the home of who can open no app (objectstack#46560)', () => {
    expect(resolveHomePath([SETUP], null, null, null, [SETUP, WORKBENCH])).toBe('/apps/com.objectstack.workbench');
    expect(resolveHomePath([SETUP, CRM], null, null, null, [SETUP, CRM, WORKBENCH])).toBe('/apps/com.acme.crm');
  });

  it('no workbench and no product app: the no-apps page at the launcher path', () => {
    expect(resolveHomePath([SETUP, STUDIO], null)).toBe(HOME_LAUNCHER_PATH);
    expect(resolveHomePath([], null)).toBe(HOME_LAUNCHER_PATH);
    expect(resolveHomePath(undefined, undefined)).toBe(HOME_LAUNCHER_PATH);
  });

  // objectstack#39887 — the person's own choice, after isDefault and default_on.
  it('"the workbench" puts the workbench ahead of the last app', () => {
    expect(resolveHomePath([SETUP, CRM, WORKBENCH], 'crm', null, 'workbench')).toBe('/apps/com.objectstack.workbench');
  });

  it('"the app I used last", and no choice, keep the last app first', () => {
    expect(resolveHomePath([SETUP, CRM, WORKBENCH], 'crm', null, 'last_app')).toBe('/apps/com.acme.crm');
    expect(resolveHomePath([SETUP, CRM, WORKBENCH], 'crm', null, null)).toBe('/apps/com.acme.crm');
    expect(resolveHomePath([SETUP, CRM, WORKBENCH], null, null, 'last_app')).toBe('/apps/com.objectstack.workbench');
  });

  it('isDefault and default_on still beat "the workbench"', () => {
    const apps = [SETUP, CRM, { name: 'ops' }, WORKBENCH];
    expect(resolveHomePath(apps, 'crm', { ops: 'default_on' }, 'workbench')).toBe('/apps/ops');
    expect(resolveHomePath([...apps, { name: 'portal', isDefault: true }], 'crm', null, 'workbench')).toBe('/apps/portal');
  });

  it('"the workbench" with no workbench served: the last app, then the first product app', () => {
    expect(resolveHomePath([SETUP, { name: 'sales' }, CRM], 'crm', null, 'workbench')).toBe('/apps/com.acme.crm');
    expect(resolveHomePath([SETUP, { name: 'sales' }, CRM], null, null, 'workbench')).toBe('/apps/sales');
  });
});
