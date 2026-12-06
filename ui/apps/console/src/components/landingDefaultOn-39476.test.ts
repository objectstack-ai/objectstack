/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * A permission set's `tabPermissions[app] = 'default_on'` is its holders'
 * first-landing app (the maintainer's ruling on #39408 item 2, option D). At
 * every width the landing order is (objectstack#39872): the app declaring
 * `isDefault`, then the first visible app the caller's MERGED map marks
 * `default_on` (in the list's order), then the last app, then the workbench,
 * then the first visible product app, then `/home`.
 *
 * Two readers ask that question — `/`'s `resolveLandingPath` here and
 * the chrome's `resolveHomePath` in `@object-ui/app-shell` — and
 * `landingHomeParity-7256.test.ts` says why they are held equal by behaviour
 * rather than by an import. This file holds them equal on the new step, and
 * pins each cell of the order on both.
 */
import { describe, it, expect } from 'vitest';
import { HOME_LAUNCHER_PATH, resolveHomePath } from '@object-ui/app-shell';
import { resolveLandingPath } from './RootLandingRedirect';

const SETUP = { name: 'setup', _packageId: 'com.objectstack.setup' };
const DEMO = { name: 'showcase' };
const WORK = { name: 'repairs' };

type Tabs = Record<string, string> | null | undefined;

/** Both readers, asserted equal, answering one path. */
function both(apps: any[], lastApp: string | null, tabs: Tabs): string {
  const landing = resolveLandingPath(apps, lastApp, tabs);
  expect(resolveHomePath(apps, lastApp, tabs)).toBe(landing);
  return landing;
}

describe('default_on — the first-landing app a held permission set declares', () => {
  it('a new hire with no last app lands in the default_on app, not the first app', () => {
    expect(both([DEMO, WORK, SETUP], null, { repairs: 'default_on', showcase: 'visible' })).toBe('/apps/repairs');
  });

  it('the control: without the map, or with no default_on value, the order is today\'s', () => {
    expect(both([DEMO, WORK, SETUP], null, undefined)).toBe('/apps/showcase');
    expect(both([DEMO, WORK, SETUP], null, null)).toBe('/apps/showcase');
    expect(both([DEMO, WORK, SETUP], null, {})).toBe('/apps/showcase');
    expect(both([DEMO, WORK, SETUP], null, { repairs: 'visible' })).toBe('/apps/showcase');
    expect(both([DEMO, WORK, SETUP], null, { repairs: 'default_off' })).toBe('/apps/showcase');
  });

  it('default_on beats the last app (objectstack#39872)', () => {
    expect(both([DEMO, WORK, SETUP], 'showcase', { repairs: 'default_on' })).toBe('/apps/repairs');
    // …and with no default_on value the last app decides.
    expect(both([DEMO, WORK, SETUP], 'showcase', { repairs: 'visible' })).toBe('/apps/showcase');
  });

  it('a last app that is gone falls through to default_on', () => {
    expect(both([DEMO, WORK, SETUP], 'removed', { repairs: 'default_on' })).toBe('/apps/repairs');
  });

  it('the app-wide isDefault declaration outranks default_on (objectstack#39872)', () => {
    const apps = [{ name: 'showcase', isDefault: true }, WORK, SETUP];
    expect(both(apps, null, { repairs: 'default_on' })).toBe('/apps/showcase');
    expect(both(apps, null, { repairs: 'visible' })).toBe('/apps/showcase');
  });

  it('default_on beats the workbench', () => {
    const apps = [DEMO, WORK, SETUP, { name: 'workbench', _packageId: 'com.objectstack.workbench' }];
    expect(both(apps, null, { repairs: 'default_on' })).toBe('/apps/repairs');
    expect(both(apps, null, {})).toBe('/apps/com.objectstack.workbench');
  });

  it('several default_on apps: the first in the list\'s order, whatever the map\'s key order', () => {
    const apps = [DEMO, { name: 'ops' }, WORK, SETUP];
    expect(both(apps, null, { repairs: 'default_on', ops: 'default_on' })).toBe('/apps/ops');
  });

  it('a default_on app that is hidden or switched off is skipped', () => {
    expect(both([DEMO, { name: 'repairs', hidden: true }, SETUP], null, { repairs: 'default_on' })).toBe('/apps/showcase');
    expect(both([DEMO, { name: 'repairs', active: false }, SETUP], null, { repairs: 'default_on' })).toBe('/apps/showcase');
  });

  it('a default_on app missing from the served list (a set hides it) is not landed on', () => {
    // The served list is already narrowed by `/me/apps`; the map can still
    // name an app that list dropped.
    expect(both([DEMO, SETUP], null, { repairs: 'default_on' })).toBe('/apps/showcase');
  });

  it('a declared default_on on a platform app is honoured — it is a declaration, not a guess', () => {
    expect(both([DEMO, SETUP], null, { setup: 'default_on' })).toBe('/apps/com.objectstack.setup');
  });

  it('lands on the app\'s package-id address, the one the sidebar builds', () => {
    const apps = [DEMO, { name: 'repairs', _packageId: 'com.acme.repairs' }, SETUP];
    expect(both(apps, null, { repairs: 'default_on' })).toBe('/apps/com.acme.repairs');
  });

  it('no product app and no default_on: both fall back to /home', () => {
    expect(both([SETUP], null, { repairs: 'default_on' })).toBe(HOME_LAUNCHER_PATH);
  });
});
