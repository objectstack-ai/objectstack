// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39108] A navigation group a package CONTRIBUTES may carry `renamedFrom`
 * too, and the spec's AppSchema rule (`checkAppNavGroupRenamedFrom`) never sees
 * it next to the app's own groups: the contribution fold merges it in later.
 * Before this card, a contributed group claiming an old id that an app group
 * already claims, or that is a live group id of the app, went unannounced and
 * `resolveNavGroup` picked one by tree order.
 *
 * The fold now announces each such clash once, at `warn`, naming both sides
 * and the old id; the items are placed exactly as before (a warning, never a
 * refusal — the family's option B). `packages/objectql/vitest.config.ts` pins
 * `OS_REGISTRY_LOG=warn`, and each registry here sets `logLevel = 'warn'` too.
 */

import { describe, it, expect } from 'vitest';
import { SchemaRegistry } from './registry.js';
import { NavGroupClaimLedger } from './nav-contribution-diagnostics.js';

type NavItem = { id?: string; type?: string; children?: NavItem[] };

const idsOf = (items: NavItem[] | undefined) => (items ?? []).map((i) => i.id);

/** The host app: `group_new` took `group_old` over; `group_live` is an ordinary group. */
const hostApp = () => ({
  name: 'crm_app',
  label: 'CRM',
  navigation: [
    { id: 'group_live', type: 'group', label: 'Live', children: [] },
    { id: 'group_new', type: 'group', label: 'New', renamedFrom: ['group_old'], children: [] },
  ],
});

/** A top-level contributed group carrying `renamedFrom`. */
const contributedGroup = (id: string, renamedFrom: string[]) => ({
  id, type: 'group', label: id, renamedFrom, children: [],
});

type Contribution = { packageId: string; items: unknown[]; group?: string; priority?: number };

/** Register the host app and the contributions, then read the app twice at `warn`. */
const foldAtWarn = (contributions: Contribution[]) => {
  const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
  registry.logLevel = 'warn';
  registry.registerApp(hostApp(), 'com.acme.crm');
  for (const c of contributions) {
    registry.registerAppNavContribution(
      { app: 'crm_app', items: c.items, ...(c.group ? { group: c.group } : {}), ...(c.priority ? { priority: c.priority } : {}) },
      c.packageId,
    );
  }
  const read = () => {
    const warns: string[] = [];
    const ow = console.warn;
    console.warn = (...a: unknown[]) => { warns.push(a.map(String).join(' ')); };
    let app: { navigation?: NavItem[] };
    try {
      app = registry.getApp('crm_app') as { navigation?: NavItem[] };
    } finally {
      console.warn = ow;
    }
    // A snapshot: the fold pushes contributed items by reference, so a group
    // that arrived by contribution is the registered object itself, and a
    // second read appends into it again. Not this card's to judge.
    return { warns, nav: structuredClone(app.navigation ?? []) };
  };
  return { first: read(), second: read(), registry };
};

describe('#39108 — a contributed group\'s `renamedFrom` that clashes with the target app is announced by name', () => {
  it('app-group claim vs contributed claim: one warning naming the app, the package and the old id', () => {
    const { first, second, registry } = foldAtWarn([
      { packageId: 'com.acme.crm.cpq', items: [contributedGroup('group_cpq', ['group_old'])] },
    ]);
    expect(first.warns).toHaveLength(1);
    const line = first.warns[0];
    expect(line).toContain('Package "com.acme.crm.cpq"');
    expect(line).toContain('group "group_cpq"');
    expect(line).toContain('"group_old"');
    expect(line).toContain('group "group_new" of app "crm_app"\'s own navigation');
    expect(line).toContain('already lists "group_old"');
    // A warning, not a refusal and not a move: the group still lands at the top level.
    expect(idsOf(first.nav)).toEqual(['group_live', 'group_new', 'group_cpq']);
    // Once per registry, however often the app is read; and not a relocation.
    expect(second.warns).toEqual([]);
    expect(registry.getAppNavDiagnostics('crm_app')).toEqual([]);
  });

  it('live id vs contributed claim: one warning saying the entry is never read', () => {
    const { first, second } = foldAtWarn([
      { packageId: 'com.acme.crm.cpq', items: [contributedGroup('group_cpq', ['group_live'])] },
    ]);
    expect(first.warns).toHaveLength(1);
    const line = first.warns[0];
    expect(line).toContain('Package "com.acme.crm.cpq"');
    expect(line).toContain('"group_live" is the id of a live group there');
    expect(line).toContain('group "group_live" of app "crm_app"\'s own navigation');
    expect(line).toContain('never reaches "group_cpq"');
    expect(second.warns).toEqual([]);
  });

  it('two contributed groups from different packages claiming one old id: the second is announced, naming both packages', () => {
    const { first } = foldAtWarn([
      { packageId: 'com.acme.a', priority: 100, items: [contributedGroup('group_a', ['group_retired'])] },
      { packageId: 'com.acme.b', priority: 300, items: [contributedGroup('group_b', ['group_retired'])] },
    ]);
    expect(first.warns).toHaveLength(1);
    expect(first.warns[0]).toContain('Package "com.acme.b" contributes group "group_b"');
    expect(first.warns[0]).toContain('group "group_a" contributed by package "com.acme.a" already lists "group_retired"');
  });

  it('a contributed claim on an id a LATER contributed group declares is reported against the claimant', () => {
    const { first } = foldAtWarn([
      { packageId: 'com.acme.a', priority: 100, items: [contributedGroup('group_a', ['group_x'])] },
      { packageId: 'com.acme.b', priority: 300, items: [{ id: 'group_x', type: 'group', label: 'X', children: [] }] },
    ]);
    expect(first.warns).toHaveLength(1);
    expect(first.warns[0]).toContain('Package "com.acme.a" contributes group "group_a"');
    expect(first.warns[0]).toContain('group "group_x" contributed by package "com.acme.b"');
  });

  it('a group nested inside a contributed item is judged too', () => {
    const { first } = foldAtWarn([
      {
        packageId: 'com.acme.crm.cpq',
        group: 'group_live',
        items: [{ id: 'group_outer', type: 'group', label: 'Outer', children: [contributedGroup('group_inner', ['group_old'])] }],
      },
    ]);
    expect(first.warns).toHaveLength(1);
    expect(first.warns[0]).toContain('group "group_inner"');
  });

  it('CONTROL: distinct old ids raise nothing, and a contribution aimed at each lands where `renamedFrom` says', () => {
    const cpq = { id: 'nav_cpq', type: 'object', objectName: 'crm_cpq', label: 'cpq' };
    const quote = { id: 'nav_quote', type: 'object', objectName: 'crm_quote', label: 'quote' };
    const { first } = foldAtWarn([
      { packageId: 'com.acme.a', priority: 100, items: [contributedGroup('group_a', ['group_a_legacy'])] },
      { packageId: 'com.acme.b', priority: 100, items: [contributedGroup('group_b', ['group_b_legacy'])] },
    ]);
    expect(first.warns).toEqual([]);

    // The same distinct claims, with contributions aimed at the old ids: only
    // the #39053 rename notices, and each lands in its own claimant.
    const aimed = foldAtWarn([
      { packageId: 'com.acme.a', priority: 100, items: [contributedGroup('group_a', ['group_a_legacy'])] },
      { packageId: 'com.acme.c', priority: 300, group: 'group_a_legacy', items: [cpq] },
      { packageId: 'com.acme.d', priority: 300, group: 'group_old', items: [quote] },
    ]).first;
    expect(aimed.warns.every((w) => w.includes('[nav_contribution_group_renamed]'))).toBe(true);
    expect(aimed.warns).toHaveLength(2);
    const groupA = aimed.nav.find((n) => n.id === 'group_a');
    const groupNew = aimed.nav.find((n) => n.id === 'group_new');
    expect(idsOf(groupA?.children)).toEqual(['nav_cpq']);
    expect(idsOf(groupNew?.children)).toEqual(['nav_quote']);
  });

  it('the ledger returns the structured finding: severity, both sides and the clash kind', () => {
    const ledger = new NavGroupClaimLedger('crm_app', hostApp().navigation);
    expect(ledger.admit([contributedGroup('group_p', ['group_p_legacy'])], 'com.acme.p')).toEqual([]);
    const found = ledger.admit(
      [contributedGroup('group_q', ['group_old', 'group_live', 'group_p_legacy', 'group_q'])],
      'com.acme.q',
    );
    expect(found.map((f) => [f.clash, f.packageId, f.group, f.renamedFrom, f.otherGroup, f.otherOwner])).toEqual([
      ['claimed', 'com.acme.q', 'group_q', 'group_old', 'group_new', { by: 'app' }],
      ['live', 'com.acme.q', 'group_q', 'group_live', 'group_live', { by: 'app' }],
      ['claimed', 'com.acme.q', 'group_q', 'group_p_legacy', 'group_p', { by: 'package', packageId: 'com.acme.p' }],
    ]);
    expect(found.every((f) => f.severity === 'warning' && f.app === 'crm_app')).toBe(true);
  });
});
