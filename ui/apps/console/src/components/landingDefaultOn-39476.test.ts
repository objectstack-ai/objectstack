/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * A permission set's `tabPermissions[app] = 'default_on'` is its holders'
 * first-landing app (the maintainer's ruling on #39408 item 2, option D). From
 * 768 px up the landing order is: the last app, then the first visible app the
 * caller's MERGED map marks `default_on` (in the list's order), then the app
 * declaring `isDefault`, then the first visible product app, then `/home`.
 *
 * Two readers ask that question — `/`'s `resolveDesktopLandingPath` here and
 * the chrome's `resolveDesktopHomePath` in `@object-ui/app-shell` — and
 * `landingHomeParity-7256.test.ts` says why they are held equal by behaviour
 * rather than by an import. This file holds them equal on the new step, and
 * pins each cell of the order on both.
 */
import { describe, it, expect } from 'vitest';
import { HOME_LAUNCHER_PATH, resolveDesktopHomePath } from '@object-ui/app-shell';
import { resolveDesktopLandingPath, resolvePhoneLandingPath } from './RootLandingRedirect';

const SETUP = { name: 'setup', _packageId: 'com.objectstack.setup' };
const DEMO = { name: 'showcase' };
const WORK = { name: 'repairs' };

type Tabs = Record<string, string> | null | undefined;

/** Both desktop readers, asserted equal, answering one path. */
function bothDesktop(apps: any[], lastApp: string | null, tabs: Tabs): string {
  const landing = resolveDesktopLandingPath(apps, lastApp, tabs);
  expect(resolveDesktopHomePath(apps, lastApp, tabs)).toBe(landing);
  return landing;
}

describe('default_on — the first-landing app a held permission set declares', () => {
  it('a new hire with no last app lands in the default_on app, not the first app', () => {
    expect(bothDesktop([DEMO, WORK, SETUP], null, { repairs: 'default_on', showcase: 'visible' })).toBe('/apps/repairs');
  });

  it('the control: without the map, or with no default_on value, the order is today\'s', () => {
    expect(bothDesktop([DEMO, WORK, SETUP], null, undefined)).toBe('/apps/showcase');
    expect(bothDesktop([DEMO, WORK, SETUP], null, null)).toBe('/apps/showcase');
    expect(bothDesktop([DEMO, WORK, SETUP], null, {})).toBe('/apps/showcase');
    expect(bothDesktop([DEMO, WORK, SETUP], null, { repairs: 'visible' })).toBe('/apps/showcase');
    expect(bothDesktop([DEMO, WORK, SETUP], null, { repairs: 'default_off' })).toBe('/apps/showcase');
  });

  it('the last app still wins (「上次用的优先」)', () => {
    expect(bothDesktop([DEMO, WORK, SETUP], 'showcase', { repairs: 'default_on' })).toBe('/apps/showcase');
  });

  it('a last app that is gone falls through to default_on', () => {
    expect(bothDesktop([DEMO, WORK, SETUP], 'removed', { repairs: 'default_on' })).toBe('/apps/repairs');
  });

  it('default_on outranks the app-wide isDefault declaration', () => {
    const apps = [{ name: 'showcase', isDefault: true }, WORK, SETUP];
    expect(bothDesktop(apps, null, { repairs: 'default_on' })).toBe('/apps/repairs');
    // …and isDefault still decides when no held set marks an app default_on.
    expect(bothDesktop(apps, null, { repairs: 'visible' })).toBe('/apps/showcase');
  });

  it('several default_on apps: the first in the list\'s order, whatever the map\'s key order', () => {
    const apps = [DEMO, { name: 'ops' }, WORK, SETUP];
    expect(bothDesktop(apps, null, { repairs: 'default_on', ops: 'default_on' })).toBe('/apps/ops');
  });

  it('a default_on app that is hidden or switched off is skipped', () => {
    expect(bothDesktop([DEMO, { name: 'repairs', hidden: true }, SETUP], null, { repairs: 'default_on' })).toBe('/apps/showcase');
    expect(bothDesktop([DEMO, { name: 'repairs', active: false }, SETUP], null, { repairs: 'default_on' })).toBe('/apps/showcase');
  });

  it('a default_on app missing from the served list (a set hides it) is not landed on', () => {
    // The served list is already narrowed by `/me/apps`; the map can still
    // name an app that list dropped.
    expect(bothDesktop([DEMO, SETUP], null, { repairs: 'default_on' })).toBe('/apps/showcase');
  });

  it('a declared default_on on a platform app is honoured — it is a declaration, not a guess', () => {
    expect(bothDesktop([DEMO, SETUP], null, { setup: 'default_on' })).toBe('/apps/com.objectstack.setup');
  });

  it('lands on the app\'s package-id address, the one the sidebar builds', () => {
    const apps = [DEMO, { name: 'repairs', _packageId: 'com.acme.repairs' }, SETUP];
    expect(bothDesktop(apps, null, { repairs: 'default_on' })).toBe('/apps/com.acme.repairs');
  });

  it('no product app and no default_on: both fall back to /home', () => {
    expect(bothDesktop([SETUP], null, { repairs: 'default_on' })).toBe(HOME_LAUNCHER_PATH);
  });

  it('a phone is unchanged: it keeps its declared landing and its app list', () => {
    expect(resolvePhoneLandingPath([DEMO, WORK, SETUP], null)).toBe('/home');
  });
});
