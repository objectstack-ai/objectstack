// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { resolveLandingPath, isAppListConclusive } from './RootLandingRedirect';

const SETUP = { name: 'setup', _packageId: 'com.objectstack.setup' };
const STUDIO = { name: 'studio', _packageId: 'com.objectstack.studio' };
const WORKBENCH = { name: 'workbench', _packageId: 'com.objectstack.workbench' };
const WB = '/apps/com.objectstack.workbench';

// objectstack#39872 — one order at every width: the declared default, a held
// set's default_on app, the last app, the workbench, the first product app,
// then /home (the no-apps page). One describe per step.
describe('resolveLandingPath — 1. the declared default (isDefault ROUTES, not just badges)', () => {
  it('routes to the App marked isDefault', () => {
    expect(resolveLandingPath([{ name: 'crm' }, { name: 'cloud_control', isDefault: true }, SETUP, WORKBENCH])).toBe(
      '/apps/cloud_control',
    );
  });

  it('beats default_on, the last app and the workbench', () => {
    const apps = [{ name: 'crm' }, { name: 'ops' }, { name: 'portal', isDefault: true }, WORKBENCH];
    expect(resolveLandingPath(apps, 'crm', { ops: 'default_on' })).toBe('/apps/portal');
  });

  it('takes the first declaration, reads `=== true` strictly, and ignores a nameless one', () => {
    expect(resolveLandingPath([{ name: 'alpha', isDefault: true }, { name: 'beta', isDefault: true }])).toBe('/apps/alpha');
    expect(resolveLandingPath([{ name: 'crm', isDefault: 'false' as unknown as boolean }, WORKBENCH])).toBe(WB);
    expect(resolveLandingPath([{ isDefault: true }, WORKBENCH])).toBe(WB);
  });

  it('still lands in Setup when the deployment DECLARES it — a declared landing wins', () => {
    expect(resolveLandingPath([{ ...SETUP, isDefault: true }, WORKBENCH])).toBe('/apps/com.objectstack.setup');
  });

  it('lands on the package id, never the name alias (objectstack-ai/objectstack#26183)', () => {
    expect(resolveLandingPath([{ name: 'clm', _packageId: 'app.objectstack.hotclm', isDefault: true }, SETUP])).toBe(
      '/apps/app.objectstack.hotclm',
    );
    // A package id the package's FIRST app answers to is not the second app's address.
    expect(
      resolveLandingPath([
        { name: 'crm', _packageId: 'com.acme.suite' },
        { name: 'ops', _packageId: 'com.acme.suite', isDefault: true },
      ]),
    ).toBe('/apps/ops');
  });
});

describe('resolveLandingPath — 2. a held permission set\'s default_on app (#39408 item 2, option D)', () => {
  const APPS = [{ name: 'showcase' }, { name: 'repairs' }, SETUP, WORKBENCH];

  it('beats the last app and the workbench', () => {
    expect(resolveLandingPath(APPS, 'showcase', { repairs: 'default_on' })).toBe('/apps/repairs');
    expect(resolveLandingPath(APPS, null, { repairs: 'default_on' })).toBe('/apps/repairs');
  });

  it('only a `default_on` value counts, and an absent map skips the step', () => {
    expect(resolveLandingPath(APPS, null, { repairs: 'visible' })).toBe(WB);
    expect(resolveLandingPath(APPS, null, { repairs: 'default_off' })).toBe(WB);
    expect(resolveLandingPath(APPS, null, {})).toBe(WB);
    expect(resolveLandingPath(APPS, null, null)).toBe(WB);
    expect(resolveLandingPath(APPS, null, undefined)).toBe(WB);
  });

  it('a hidden or switched-off default_on app is skipped', () => {
    const apps = [{ name: 'repairs', hidden: true }, { name: 'off', active: false }, WORKBENCH];
    expect(resolveLandingPath(apps, null, { repairs: 'default_on', off: 'default_on' })).toBe(WB);
  });
});

describe('resolveLandingPath — 3. the last app (existing users keep landing where they worked)', () => {
  const APPS = [SETUP, { name: 'crm', _packageId: 'com.acme.crm' }, { name: 'service' }, WORKBENCH];

  it('beats the workbench, at its address segment', () => {
    expect(resolveLandingPath(APPS, 'service')).toBe('/apps/service');
    expect(resolveLandingPath(APPS, 'crm')).toBe('/apps/com.acme.crm');
  });

  it('a last-used Setup is still where the person was, and the workbench may be the last app', () => {
    expect(resolveLandingPath(APPS, 'setup')).toBe('/apps/com.objectstack.setup');
    expect(resolveLandingPath(APPS, 'workbench')).toBe(WB);
  });

  it('a last app that is gone, hidden or switched off is ignored', () => {
    expect(resolveLandingPath(APPS, 'removed')).toBe(WB);
    expect(resolveLandingPath([...APPS, { name: 'secret', hidden: true }], 'secret')).toBe(WB);
    expect(resolveLandingPath([...APPS, { name: 'off', active: false }], 'off')).toBe(WB);
  });
});

describe('resolveLandingPath — 4. the workbench (a new user\'s first sign-in)', () => {
  it('a fresh environment lands on the workbench — never Setup, never the no-apps page', () => {
    expect(resolveLandingPath([SETUP, WORKBENCH])).toBe(WB);
    expect(resolveLandingPath([SETUP, STUDIO, WORKBENCH], null, {})).toBe(WB);
  });

  it('beats the first product app, wherever it is listed', () => {
    expect(resolveLandingPath([{ name: 'crm' }, { name: 'ops' }, SETUP, WORKBENCH], null)).toBe(WB);
  });

  it('is matched by its package id, whatever its name', () => {
    expect(resolveLandingPath([SETUP, { name: 'home_base', _packageId: 'com.objectstack.workbench' }])).toBe(WB);
    // An app merely NAMED workbench is somebody's product app, not the platform's.
    expect(resolveLandingPath([SETUP, { name: 'workbench' }, { name: 'crm' }])).toBe('/apps/workbench');
  });
});

describe('resolveLandingPath — 5. the first product app (a hidden workbench, or none)', () => {
  it('THE HIDDEN WORKBENCH: a member whose sets hide it (absent from /me/apps) lands in the first app they can see', () => {
    const served = [SETUP, { name: 'sales' }, { name: 'crm' }]; // workbench withheld by a permission set
    expect(resolveLandingPath(served, null)).toBe('/apps/sales');
  });

  it('a workbench record that is hidden is skipped the same way; `active: false` does not switch it off (objectstack#46560)', () => {
    expect(resolveLandingPath([{ ...WORKBENCH, hidden: true }, SETUP, { name: 'sales' }])).toBe('/apps/sales');
    expect(resolveLandingPath([{ ...WORKBENCH, active: false }, SETUP, { name: 'sales' }])).toBe(WB);
  });

  it('skips the platform built-ins, hidden and switched-off apps (objectui#4048)', () => {
    expect(
      resolveLandingPath([SETUP, STUDIO, { name: 'secret', hidden: true }, { name: 'off', active: false }, { name: 'sales' }]),
    ).toBe('/apps/sales');
  });

  it('matches Setup by package id, and a package-less Setup by name', () => {
    expect(resolveLandingPath([{ name: 'platform_admin', _packageId: 'com.objectstack.setup' }, { name: 'a' }])).toBe(
      '/apps/a',
    );
    expect(resolveLandingPath([{ name: 'setup' }, { name: 'a' }])).toBe('/apps/a');
  });

  it('⛔ counts an UNPUBLISHED App as visible — `_unpublished` is a server gate, not a landing filter', () => {
    // The REST metadata gate already withholds unpublished apps from everyone
    // who should not see them, so an app that reaches this resolver is one the
    // viewer is entitled to. Declared as a const so the extra key is not
    // excess-property-checked against `LandingApp`.
    const apps = [{ name: 'draft_app', _unpublished: true }, { name: 'main' }];
    expect(resolveLandingPath(apps)).toBe('/apps/draft_app');
  });
});

describe('resolveLandingPath — 6. /home, the no-apps page', () => {
  it('only built-ins and no workbench: /home, never Setup\'s audit dashboard (objectui#4048)', () => {
    expect(resolveLandingPath([SETUP])).toBe('/home');
    expect(resolveLandingPath([SETUP, STUDIO], null)).toBe('/home');
  });

  it('nobody with a workbench reads the no-apps page: hidden by a set or by its record, it is still the home (objectstack#46560)', () => {
    const home = '/apps/com.objectstack.workbench';
    expect(resolveLandingPath([SETUP], null, null, null, [SETUP, WORKBENCH])).toBe(home);
    expect(resolveLandingPath([], null, null, null, [WORKBENCH])).toBe(home);
    expect(resolveLandingPath([{ ...WORKBENCH, hidden: true }, SETUP])).toBe(home);
    // An override cannot switch it off.
    expect(resolveLandingPath([SETUP, { ...WORKBENCH, active: false }])).toBe(home);
    expect(resolveLandingPath([SETUP], null, null, null, [SETUP, { ...WORKBENCH, active: false }])).toBe(home);
    // An app they can open, and the app they had last, still come first.
    expect(resolveLandingPath([SETUP, { name: 'crm' }], null, null, null, [SETUP, { name: 'crm' }, WORKBENCH])).toBe('/apps/crm');
    expect(resolveLandingPath([SETUP], 'setup', null, null, [SETUP, WORKBENCH])).toBe('/apps/com.objectstack.setup');
  });

  it('no apps at all', () => {
    expect(resolveLandingPath([])).toBe('/home');
    expect(resolveLandingPath(null)).toBe('/home');
    expect(resolveLandingPath(undefined)).toBe('/home');
  });
});

// ── objectui#4233 — "empty" and "unknown" are different facts ────────────
//
// Note what is NOT changed above: every `resolveLandingPath` pin, including
// `[]` → `/home`, still holds. `[]` remains a legitimate input with a
// legitimate answer — the fallthrough is correct when the emptiness is REAL.
// What the resolver never had was the ability to tell a real emptiness from a
// `GET /meta/app` that 401'd or 5xx'd, because `MetadataProvider.ensureType`
// catches and resolves `[]`: nothing rejects, `loading` goes false, and the
// error arrives wearing the same shape as the answer.
//
// This predicate is the seam, and it deliberately reads the metadata context's
// OWN per-type status rather than introducing a second dialect of
// loading/auth state for the landing path to consult.
describe('isAppListConclusive — is this list an answer, or an unknown?', () => {
  it('trusts a settled `ready` list — the fetch happened and this is what came back', () => {
    expect(isAppListConclusive('ready')).toBe(true);
  });

  it('THE FIX: refuses an `error` list — empty-because-401 is UNKNOWN, not "no apps"', () => {
    expect(isAppListConclusive('error')).toBe(false);
  });

  it('refuses a list that is still in flight or was never asked for', () => {
    expect(isAppListConclusive('loading')).toBe(false);
    expect(isAppListConclusive('idle')).toBe(false);
  });

  it('treats an absent status as ready — the context documents `getTypeStatus` as optional', () => {
    // `MetadataContextValue.getTypeStatus` is declared optional so hand-rolled
    // context values (tests, embedders) keep working, and its own doc comment
    // states "absent means always ready". Reading `undefined` as inconclusive
    // would hang every such consumer on the loading fallback forever.
    expect(isAppListConclusive(undefined)).toBe(true);
  });
});
