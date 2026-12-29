import { describe, it, expect } from 'vitest';
import { appRouteSegment, matchAppBySegment, appAddressSegment, canonicalAppPathname, navigationOnAppAddress, isSameApp, appIdentityKey, sharesAppName, filterActiveApps, resolveHostAppSegment, resolveApprovalsHostSegment, isApprovalsInboxLink, appStudioDesignPath, appStudioSurfacePath, appStudioObjectPath, appStudioRoutePath } from '../appRoute';

/**
 * ADR-0048 (option A) — package-id route segment.
 */
describe('appRouteSegment', () => {
  it('returns the package id when present', () => {
    expect(appRouteSegment({ name: 'crm', _packageId: 'com.acme.crm' })).toBe('com.acme.crm');
  });
  it('falls back to the app name when no package id', () => {
    expect(appRouteSegment({ name: 'crm' })).toBe('crm');
  });
  it('returns undefined for nullish input', () => {
    expect(appRouteSegment(undefined)).toBeUndefined();
    expect(appRouteSegment(null)).toBeUndefined();
  });
});

describe('matchAppBySegment', () => {
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };
  const hr = { name: 'crm', _packageId: 'com.beta.crm' }; // same display name, different vendor
  const apps = [crm, hr];

  it('matches by package id (disambiguates same-named apps)', () => {
    expect(matchAppBySegment(apps, 'com.acme.crm')).toBe(crm);
    expect(matchAppBySegment(apps, 'com.beta.crm')).toBe(hr);
  });
  it('falls back to matching by name (legacy/alias URL)', () => {
    expect(matchAppBySegment([{ name: 'sales' }], 'sales')).toEqual({ name: 'sales' });
  });
  it('prefers a package-id match over a name match', () => {
    const byName = { name: 'com.acme.crm' }; // pathological: an app literally named like a pkg id
    expect(matchAppBySegment([byName, crm], 'com.acme.crm')).toBe(crm);
  });
  it('returns undefined for missing inputs', () => {
    expect(matchAppBySegment(apps, undefined)).toBeUndefined();
    expect(matchAppBySegment(null, 'com.acme.crm')).toBeUndefined();
  });
});

/**
 * objectstack#7231 / objectui#4074 — which app hosts an app-INDEPENDENT page
 * (the Approvals Inbox, `sys_inbox_message`, `sys_activity`). The producers that
 * consume this are pinned end-to-end in `HomePage.inboxLinksTarget.test.tsx` and
 * `InboxPopover.viewAllTarget.test.tsx`; these cases pin the resolution itself.
 */
/**
 * objectstack-ai/objectstack#26183 — one app, one address. A route that reached
 * its app through the name alias is rewritten onto the package id, so the
 * page's own links and the sidebar's agree.
 */
describe('appAddressSegment', () => {
  const CLM = { name: 'clm', _packageId: 'app.objectstack.hotclm' };

  it('answers the package id when it resolves back to the same app', () => {
    expect(appAddressSegment([CLM], CLM)).toBe('app.objectstack.hotclm');
  });

  it('answers the name for a package-less (runtime/DB) app', () => {
    const app = { name: 'scratch' };
    expect(appAddressSegment([app], app)).toBe('scratch');
  });

  it('answers the name when the package id opens a DIFFERENT app of the same package', () => {
    const crm = { name: 'crm', _packageId: 'com.acme.suite' };
    const ops = { name: 'ops', _packageId: 'com.acme.suite' };
    expect(appAddressSegment([crm, ops], crm)).toBe('com.acme.suite');
    expect(appAddressSegment([crm, ops], ops)).toBe('ops');
  });

  it('answers undefined for no app', () => {
    expect(appAddressSegment([CLM], undefined)).toBeUndefined();
  });
});

/**
 * objectstack#43614 — an app is its name AND its package. `appIdentityKey` is
 * the one string the shell knows it by, and `matchAppBySegment` reads it back.
 */
describe('isSameApp / appIdentityKey', () => {
  const vendorA = { name: 'sales', _packageId: 'com.vendor.a' };
  const vendorB = { name: 'sales', _packageId: 'com.vendor.b' };
  const local = { name: 'sales' };
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };

  it('one name in two packages is two apps; a re-read copy of one app is that app', () => {
    expect(isSameApp(vendorA, vendorB)).toBe(false);
    expect(isSameApp(vendorA, local)).toBe(false);
    expect(isSameApp(vendorA, { ...vendorA })).toBe(true);
    expect(isSameApp(local, { name: 'sales', _packageId: null })).toBe(true);
    expect(isSameApp(vendorA, undefined)).toBe(false);
    expect(isSameApp(undefined, undefined)).toBe(false);
  });

  it('keeps the name as the key of an app whose name nobody shares', () => {
    expect(appIdentityKey([crm, vendorA], crm)).toBe('crm');
    expect(appIdentityKey([crm], { ...crm })).toBe('crm');
    expect(appIdentityKey(undefined, crm)).toBe('crm');
  });

  it('is the address of an app whose name another package\'s app shares', () => {
    expect(appIdentityKey([vendorA, vendorB], vendorA)).toBe('com.vendor.a');
    expect(appIdentityKey([vendorA, vendorB], vendorB)).toBe('com.vendor.b');
    expect(appIdentityKey([vendorA, local], local)).toBe('sales');
  });

  it('answers undefined for no app', () => {
    expect(appIdentityKey([crm], undefined)).toBeUndefined();
  });

  // objectstack#43777 — asked before a request names an app: does the name say
  // which one? The key is no answer to that: a package's second app keeps its
  // name as its key even when another package's app has that name.
  it('sharesAppName: only another app of the name shares it', () => {
    expect(sharesAppName([vendorA, crm], vendorA)).toBe(false);
    expect(sharesAppName([vendorA, crm], { ...vendorA })).toBe(false);
    expect(sharesAppName([vendorA, vendorB], vendorA)).toBe(true);
    expect(sharesAppName([vendorA, local], local)).toBe(true);
    expect(sharesAppName(undefined, vendorA)).toBe(false);
    expect(sharesAppName([vendorA], undefined)).toBe(false);
    const second = { name: 'sales', _packageId: 'com.acme.crm' };
    const apps = [crm, second, vendorB];
    expect(appIdentityKey(apps, second)).toBe('sales');
    expect(sharesAppName(apps, second)).toBe(true);
  });

  it.each([
    ['two packages', [vendorA, vendorB, crm]],
    ['a package and a package-less app', [vendorA, local, crm]],
    ['a package-less app listed first', [local, vendorA, vendorB]],
    ['a package\'s second app shares a name', [crm, { name: 'sales', _packageId: 'com.acme.crm' }, vendorB]],
    ['the same, the other package listed first', [vendorB, crm, { name: 'sales', _packageId: 'com.acme.crm' }]],
  ])('every app has its own key and its own address, and each reads back to it: %s', (_case, apps) => {
    const keys = apps.map((app) => appIdentityKey(apps, app));
    const addresses = apps.map((app) => appAddressSegment(apps, app));
    expect(new Set(keys).size).toBe(apps.length);
    expect(new Set(addresses).size).toBe(apps.length);
    expect(keys.map((key) => matchAppBySegment(apps, key))).toEqual(apps);
    expect(addresses.map((segment) => matchAppBySegment(apps, segment))).toEqual(apps);
  });

  it('a name several packaged apps share still opens the first of them, as an old bookmark did', () => {
    expect(matchAppBySegment([vendorA, vendorB], 'sales')).toBe(vendorA);
  });
});

describe('canonicalAppPathname', () => {
  const CLM = { name: 'clm', _packageId: 'app.objectstack.hotclm' };

  it('moves a name-alias route onto the package id, the rest of the path kept', () => {
    expect(canonicalAppPathname([CLM], 'clm', '/apps/clm/clm_contract/view/my_contracts')).toBe(
      '/apps/app.objectstack.hotclm/clm_contract/view/my_contracts',
    );
    expect(canonicalAppPathname([CLM], 'clm', '/apps/clm')).toBe('/apps/app.objectstack.hotclm');
    expect(canonicalAppPathname([CLM], 'clm', '/apps/clm/')).toBe('/apps/app.objectstack.hotclm/');
  });

  it('leaves the package-id route alone — the rewrite can never loop', () => {
    const once = canonicalAppPathname([CLM], 'clm', '/apps/clm/clm_contract');
    expect(once).toBe('/apps/app.objectstack.hotclm/clm_contract');
    expect(canonicalAppPathname([CLM], 'app.objectstack.hotclm', once!)).toBeNull();
  });

  it('leaves an app whose name IS its package id alone', () => {
    const app = { name: 'crm', _packageId: 'crm' };
    expect(canonicalAppPathname([app], 'crm', '/apps/crm/account')).toBeNull();
  });

  it('leaves a package-less app on its name, and the later app of a shared package on its name', () => {
    expect(canonicalAppPathname([{ name: 'scratch' }], 'scratch', '/apps/scratch/x')).toBeNull();
    const crm = { name: 'crm', _packageId: 'com.acme.suite' };
    const ops = { name: 'ops', _packageId: 'com.acme.suite' };
    expect(canonicalAppPathname([crm, ops], 'ops', '/apps/ops/ticket')).toBeNull();
    expect(canonicalAppPathname([crm, ops], 'crm', '/apps/crm/account')).toBe('/apps/com.acme.suite/account');
  });

  it('answers null for a segment no app answers to, or a pathname outside /apps', () => {
    expect(canonicalAppPathname([CLM], 'nope', '/apps/nope/x')).toBeNull();
    expect(canonicalAppPathname([CLM], undefined, '/apps')).toBeNull();
    expect(canonicalAppPathname([CLM], 'clm', '/home')).toBeNull();
    expect(canonicalAppPathname(undefined, 'clm', '/apps/clm')).toBeNull();
  });
});

describe('navigationOnAppAddress (objectstack#46233)', () => {
  const setup = { name: 'setup', _packageId: 'com.objectstack.setup' };
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };
  const apps = [setup, crm];
  const link = (id: string, url: string) => ({ id, type: 'url' as const, label: id, url });
  const urlOf = (list: Parameters<typeof navigationOnAppAddress>[0], app: Parameters<typeof navigationOnAppAddress>[1], url: string) =>
    (navigationOnAppAddress(list, app, [link('x', url)])[0] as { url: string }).url;

  it('writes an entry that names its own app on the app address, query and hash kept', () => {
    expect(urlOf(apps, setup, '/apps/setup/system/settings/auth')).toBe('/apps/com.objectstack.setup/system/settings/auth');
    expect(urlOf(apps, setup, '/apps/setup/component/a/b?scope=environment#top')).toBe('/apps/com.objectstack.setup/component/a/b?scope=environment#top');
    expect(urlOf(apps, setup, '/apps/setup')).toBe('/apps/com.objectstack.setup');
    expect(urlOf(apps, setup, '/apps/setup?tab=a')).toBe('/apps/com.objectstack.setup?tab=a');
  });

  it('reaches entries inside groups, and keeps every untouched entry the same object', () => {
    const other = link('other', '/apps/com.objectstack.setup/system/apps');
    const plain = { id: 'g2', type: 'group' as const, label: 'G2', children: [other] };
    const tree = [{ id: 'g1', type: 'group' as const, label: 'G1', children: [link('auth', '/apps/setup/system/settings/auth'), other] }, plain];
    const out = navigationOnAppAddress(apps, setup, tree);
    expect(out[0]?.children?.map((c) => (c as { url: string }).url)).toEqual([
      '/apps/com.objectstack.setup/system/settings/auth',
      '/apps/com.objectstack.setup/system/apps',
    ]);
    expect(out[0]?.children?.[1]).toBe(other);
    expect(out[1]).toBe(plain);
    expect((tree[0]?.children[0] as { url: string }).url).toBe('/apps/setup/system/settings/auth');
  });

  it('answers the very tree when nothing points into the app by name', () => {
    const tree = [
      link('a', '/apps/crm/account'),
      link('b', 'https://example.com/apps/setup/x'),
      link('c', '/api/v1/apps/setup'),
      link('d', '/apps/setup2/x'),
      link('e', '/apps/%E0%A4%A/x'),
      link('f', '/apps'),
      { id: 's', type: 'separator' as const },
      { id: 'o', type: 'object' as const, label: 'O', objectName: 'setup' },
    ];
    expect(navigationOnAppAddress(apps, setup, tree)).toBe(tree);
    expect(navigationOnAppAddress(apps, undefined, tree)).toBe(tree);
  });

  it("keeps the name of a package's second app, and never moves a shared name to the wrong app", () => {
    const ops = { name: 'ops', _packageId: 'com.acme.crm' };
    expect(urlOf([crm, ops], ops, '/apps/ops/ticket')).toBe('/apps/ops/ticket');
    // Two packages with one name: the name opens the first, so only the first's own entries move.
    const twin = { name: 'crm', _packageId: 'com.beta.crm' };
    expect(urlOf([crm, twin], twin, '/apps/crm/account')).toBe('/apps/crm/account');
    expect(urlOf([crm, twin], crm, '/apps/crm/account')).toBe('/apps/com.acme.crm/account');
  });
});

describe('filterActiveApps', () => {
  it('keeps apps that declare neither flag (the common case)', () => {
    expect(filterActiveApps([{ name: 'crm' }])).toEqual([{ name: 'crm' }]);
  });
  it('drops deactivated and hidden apps', () => {
    const apps = [
      { name: 'crm' },
      { name: 'old', active: false },
      { name: 'account', hidden: true },
    ];
    expect(filterActiveApps(apps).map((a) => a.name)).toEqual(['crm']);
  });
  it('keeps the workbench an override switched off: it is the home (objectstack#46560)', () => {
    const workbench = { name: 'workbench', _packageId: 'com.objectstack.workbench', active: false };
    expect(filterActiveApps([workbench, { ...workbench, _packageId: 'com.acme.bench' }])).toEqual([workbench]);
    expect(filterActiveApps([{ ...workbench, hidden: true }])).toEqual([]);
  });
  it('⛔ keeps an UNPUBLISHED app — `_unpublished` is a server-side gate, not a launcher filter', () => {
    // objectstack#6955 (#4829 A1). `_unpublished` is the ADR-0045 publish gate
    // and the REST metadata gate already withholds those apps from non-builders,
    // so one that reaches this predicate belongs to a builder entitled to open
    // it. Adding an `_unpublished !== true` clause would hide a builder's own
    // in-progress app from the builder and break every link the module builds
    // into it. `hidden` is the opposite: no other enforcement point exists, so
    // the clause above is its whole implementation.
    const apps = [
      { name: 'crm' },
      { name: 'draft_app', _unpublished: true },
      { name: 'account', hidden: true, _unpublished: true },
    ];
    expect(filterActiveApps(apps).map((a) => a.name)).toEqual(['crm', 'draft_app']);
  });
  it('is idempotent, so a caller that already filtered can pass its list through', () => {
    const apps = [{ name: 'crm' }, { name: 'old', active: false }];
    expect(filterActiveApps(filterActiveApps(apps))).toEqual(filterActiveApps(apps));
  });
  it('returns an empty list for nullish input', () => {
    expect(filterActiveApps(null)).toEqual([]);
    expect(filterActiveApps(undefined)).toEqual([]);
  });
});

describe('resolveHostAppSegment', () => {
  const setup = { name: 'setup' };
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };
  const hr = { name: 'hr' };

  it('1. prefers the app the user is in / last had open', () => {
    expect(resolveHostAppSegment([setup, crm], 'com.acme.crm')).toBe('com.acme.crm');
  });

  it('1. addresses that app by its package segment, whichever spelling was remembered', () => {
    // `matchAppBySegment` accepts the name as a legacy alias; the segment we
    // emit is always the canonical one, so the link cannot disagree with the
    // app tiles about how the same app is spelled.
    expect(resolveHostAppSegment([crm], 'crm')).toBe('com.acme.crm');
  });

  it('1. re-checks the preferred name against the LIVE list and does not resurrect a dead app', () => {
    // `currentAppName` is plain React state — it outlives the app it names.
    expect(resolveHostAppSegment([hr], 'crm')).toBe('hr');
    expect(resolveHostAppSegment([hr, { name: 'crm', active: false }], 'crm')).toBe('hr');
    expect(resolveHostAppSegment([hr, { name: 'crm', hidden: true }], 'crm')).toBe('hr');
  });

  it('2. falls back to the first ACTIVE app when nothing names the current one', () => {
    expect(resolveHostAppSegment([{ name: 'old', active: false }, hr], undefined)).toBe('hr');
  });

  it('3. keeps an unchecked preferred segment when the list names no app at all', () => {
    // An empty list is "not loaded yet" as often as "no apps" — a caller
    // rendering inside `/apps/crm/…` must not be demoted to `setup`.
    expect(resolveHostAppSegment([], 'crm')).toBe('crm');
    expect(resolveHostAppSegment(undefined, 'crm')).toBe('crm');
  });

  it('4. falls back to setup only when nothing addressable is left', () => {
    expect(resolveHostAppSegment([], undefined)).toBe('setup');
    expect(resolveHostAppSegment(null, null)).toBe('setup');
    // A degenerate app carrying neither `_packageId` nor `name`: present, so
    // step 3 does not apply, but nothing to build a URL from either.
    expect(resolveHostAppSegment([{ label: 'nameless' }], 'crm')).toBe('setup');
  });

  it('CONTROL: a user whose current app IS setup resolves to setup', () => {
    // The fallback order's tail is not "never setup" — it is "an app this user
    // can actually open", and for an admin sitting in Setup that is `setup`.
    expect(resolveHostAppSegment([setup, crm], 'setup')).toBe('setup');
  });
});

/**
 * objectstack#35505 (ruling option A, item 1) — the app an approval opened
 * with no source app stays in, after the object's own app (which the request
 * page asks): the current app, then the last used app, then the first app.
 */
describe('resolveApprovalsHostSegment (objectstack#35505)', () => {
  const setup = { name: 'setup', _packageId: 'com.objectstack.setup' };
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };
  const hr = { name: 'hr' };
  const ops = { name: 'ops' };

  it('tier 2 — the current app wins over the last used app', () => {
    expect(resolveApprovalsHostSegment([setup, hr, crm], 'crm', 'hr')).toBe('com.acme.crm');
  });

  it('tier 3 — with no current app, the last used app', () => {
    expect(resolveApprovalsHostSegment([setup, hr, crm], undefined, 'crm')).toBe('com.acme.crm');
  });

  it('tier 3 — a current app the user can no longer open falls through to the last used app', () => {
    expect(resolveApprovalsHostSegment([setup, hr, { ...crm, active: false }, ops], 'crm', 'ops')).toBe('ops');
  });

  it('tier 4 — neither current nor last answers: the first app, not Setup ahead of it', () => {
    expect(resolveApprovalsHostSegment([hr, setup, crm], undefined, undefined)).toBe('hr');
    expect(resolveApprovalsHostSegment([hr, setup], 'gone', 'also_gone')).toBe('hr');
    expect(resolveApprovalsHostSegment([hr, { ...crm, hidden: true }], undefined, 'crm')).toBe('hr');
  });

  it('Setup stays the answer when it is the current or the last used app (ruling item 3)', () => {
    expect(resolveApprovalsHostSegment([hr, setup], 'setup', 'hr')).toBe('com.objectstack.setup');
    expect(resolveApprovalsHostSegment([hr, setup], undefined, 'setup')).toBe('com.objectstack.setup');
  });

  it('an unloaded list keeps the hint, current first', () => {
    expect(resolveApprovalsHostSegment([], 'crm', 'hr')).toBe('crm');
    expect(resolveApprovalsHostSegment(undefined, undefined, 'hr')).toBe('hr');
  });
});

describe('isApprovalsInboxLink (objectstack#35505)', () => {
  it('names the inbox and its request deep link, as the approvals service writes them', () => {
    expect(isApprovalsInboxLink('/system/approvals')).toBe(true);
    expect(isApprovalsInboxLink('/system/approvals?request=req_1')).toBe(true);
    expect(isApprovalsInboxLink('system/approvals?request=req_1')).toBe(true);
  });

  it('CONTROL: other links, and a segment that only starts the same way, are not it', () => {
    expect(isApprovalsInboxLink('/invoice/inv_1')).toBe(false);
    expect(isApprovalsInboxLink('/system/approvals_archive')).toBe(false);
    expect(isApprovalsInboxLink('/apps/crm/system/approvals')).toBe(false);
    expect(isApprovalsInboxLink(undefined)).toBe(false);
  });
});

/**
 * ADR-0080 — app → Studio reverse bridge.
 */
describe('appStudioDesignPath', () => {
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };

  it("resolves an admin viewing a packaged app to its package's 概览 Overview (objectstack#38392)", () => {
    expect(appStudioDesignPath(crm, true)).toBe('/studio/com.acme.crm/overview');
  });
  it('URL-encodes the package id', () => {
    expect(appStudioDesignPath({ _packageId: 'com.acme/crm' }, true)).toBe(
      '/studio/com.acme%2Fcrm/overview',
    );
  });
  it('returns null for non-admins', () => {
    expect(appStudioDesignPath(crm, false)).toBeNull();
  });
  it('returns null for apps with no owning package (runtime/DB apps)', () => {
    expect(appStudioDesignPath({ name: 'crm' }, true)).toBeNull();
    expect(appStudioDesignPath(undefined, true)).toBeNull();
    expect(appStudioDesignPath(null, true)).toBeNull();
  });
  it('returns null for the DB-authored sys_metadata pseudo-package', () => {
    expect(appStudioDesignPath({ name: 'crm', _packageId: 'sys_metadata' }, true)).toBeNull();
  });
});

/**
 * App → Studio interface deep-link: the item's page in the All-metadata area
 * (objectstack#36502 retired the Interfaces pillar it opened before).
 */
describe('appStudioSurfacePath', () => {
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };

  it('deep-links to the interface\'s item page in the All-metadata area (objectstack#36502)', () => {
    expect(appStudioSurfacePath(crm, true, { type: 'dashboard', name: 'executive_dashboard' })).toBe(
      '/studio/com.acme.crm/metadata/dashboard/executive_dashboard',
    );
  });
  it('URL-encodes the package id and the surface name', () => {
    expect(
      appStudioSurfacePath({ _packageId: 'com.acme/crm' }, true, { type: 'dashboard', name: 'sales dash' }),
    ).toBe('/studio/com.acme%2Fcrm/metadata/dashboard/sales%20dash');
  });
  it('returns null for non-admins', () => {
    expect(appStudioSurfacePath(crm, false, { type: 'dashboard', name: 'd' })).toBeNull();
  });
  it('returns null when the surface identity is incomplete', () => {
    expect(appStudioSurfacePath(crm, true, { type: 'dashboard', name: '' })).toBeNull();
    expect(appStudioSurfacePath(crm, true, { type: '', name: 'd' })).toBeNull();
    expect(appStudioSurfacePath(crm, true, null)).toBeNull();
  });
  it('returns null for apps with no owning package or the sys_metadata pseudo-package', () => {
    expect(appStudioSurfacePath({ name: 'crm' }, true, { type: 'dashboard', name: 'd' })).toBeNull();
    expect(appStudioSurfacePath({ _packageId: 'sys_metadata' }, true, { type: 'dashboard', name: 'd' })).toBeNull();
  });
});

/**
 * App → Studio object deep-link (Data pillar).
 */
describe('appStudioObjectPath', () => {
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };

  // objectstack#36904 — the object designer on its metadata address.
  it("deep-links to the object's designer", () => {
    expect(appStudioObjectPath(crm, true, 'showcase_task')).toBe('/studio/com.acme.crm/metadata/object/showcase_task');
  });
  it('URL-encodes the package id and the object name', () => {
    expect(appStudioObjectPath({ _packageId: 'com.acme/crm' }, true, 'my object')).toBe(
      '/studio/com.acme%2Fcrm/metadata/object/my%20object',
    );
  });
  it('returns null for non-admins', () => {
    expect(appStudioObjectPath(crm, false, 'account')).toBeNull();
  });
  it('returns null when the object name is missing', () => {
    expect(appStudioObjectPath(crm, true, undefined)).toBeNull();
    expect(appStudioObjectPath(crm, true, '')).toBeNull();
  });
  it('returns null for apps with no owning package or the sys_metadata pseudo-package', () => {
    expect(appStudioObjectPath({ name: 'crm' }, true, 'account')).toBeNull();
    expect(appStudioObjectPath({ _packageId: 'sys_metadata' }, true, 'account')).toBeNull();
  });
});

/**
 * App → Studio route bridge — maps a running-app route to its Studio target:
 * an interface surface (dashboard / page / report) deep-links to its
 * All-metadata item page (objectstack#36502); an object record page deep-links that object in the Data
 * pillar; everything else opens the package's Data tab.
 */
describe('appStudioRoutePath', () => {
  const crm = { name: 'crm', _packageId: 'com.acme.crm' };

  it('deep-links a dashboard route to its All-metadata item page', () => {
    expect(appStudioRoutePath(crm, true, { type: 'dashboard', name: 'executive_dashboard' })).toBe(
      '/studio/com.acme.crm/metadata/dashboard/executive_dashboard',
    );
  });

  it('deep-links a page route to its All-metadata item page (the fix — was the Data tab)', () => {
    expect(appStudioRoutePath(crm, true, { type: 'page', name: 'showcase_crm_workbench' })).toBe(
      '/studio/com.acme.crm/metadata/page/showcase_crm_workbench',
    );
  });

  it('deep-links a report route to its All-metadata item page', () => {
    expect(appStudioRoutePath(crm, true, { type: 'report', name: 'pipeline_report' })).toBe(
      '/studio/com.acme.crm/metadata/report/pipeline_report',
    );
  });

  it('deep-links an object route (routeType is the object name) to its Data-pillar surface', () => {
    // The fix: an object records page now opens THAT object, not the generic Data tab.
    expect(appStudioRoutePath(crm, true, { type: 'showcase_task', name: undefined })).toBe(
      '/studio/com.acme.crm/metadata/object/showcase_task',
    );
    // A record-detail route (name='record') still keys off the object route type.
    expect(appStudioRoutePath(crm, true, { type: 'account', name: 'record' })).toBe(
      '/studio/com.acme.crm/metadata/object/account',
    );
  });

  it("falls back to the package's 概览 Overview for the app root and the system area (objectstack#38392)", () => {
    // No route type at all (bare /apps/:pkg) → 概览.
    expect(appStudioRoutePath(crm, true, { type: undefined, name: undefined })).toBe('/studio/com.acme.crm/overview');
    // The system settings area is not an object.
    expect(appStudioRoutePath(crm, true, { type: 'system', name: 'members' })).toBe('/studio/com.acme.crm/overview');
  });

  it("falls back to the package's 概览 Overview for an interface list route (no surface name)", () => {
    // e.g. /apps/:pkg/page with no specific page selected.
    expect(appStudioRoutePath(crm, true, { type: 'page', name: undefined })).toBe('/studio/com.acme.crm/overview');
  });

  it('returns null for non-admins (bridge hidden), for both surface and Data targets', () => {
    expect(appStudioRoutePath(crm, false, { type: 'page', name: 'showcase_crm_workbench' })).toBeNull();
    expect(appStudioRoutePath(crm, false, { type: 'account', name: undefined })).toBeNull();
  });

  it('returns null when the app has no owning package (runtime/DB apps)', () => {
    expect(appStudioRoutePath({ name: 'crm' }, true, { type: 'page', name: 'p' })).toBeNull();
    expect(appStudioRoutePath({ _packageId: 'sys_metadata' }, true, { type: 'page', name: 'p' })).toBeNull();
  });
});
