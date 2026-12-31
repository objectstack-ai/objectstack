// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39945 — a favorite belongs to the app its stored address names,
 * resolved as the `/apps/:appName/*` route resolves its segment (the package
 * id, then the name), and its star reads one of three states from there.
 * A favorite no app owns (a conversation, an app that no longer resolves, a
 * nav pin) reads "starred here" everywhere.
 */

import { describe, expect, it } from 'vitest';
import { favoriteOwner, favoriteStarState, navPinOwner } from '../favoriteOwner';
// The source under test loads these on first use; their load is paid at collection.
import '@objectstack/formula/eval-permissions';

const CRM = { name: 'crm', _packageId: 'com.acme.crm', label: 'CRM' };
const SALES = { name: 'sales', label: 'Sales' };
const APPS = [CRM, SALES];

const record = (href: string) => ({ type: 'record' as const, href });

describe('favoriteOwner', () => {
  it('is the app the address names, by package id or by name, as the route resolves it', () => {
    expect(favoriteOwner(record('/apps/com.acme.crm/crm_lead/record/1'), APPS)).toBe(CRM);
    expect(favoriteOwner(record('/apps/crm/crm_lead/record/1'), APPS)).toBe(CRM);
    expect(favoriteOwner(record('/apps/sales/opportunity'), APPS)).toBe(SALES);
  });

  it('is no app for a conversation, an address off the console, an app that is gone, or a nav pin', () => {
    expect(favoriteOwner({ type: 'conversation', href: '/ai/c/abc' }, APPS)).toBeUndefined();
    expect(favoriteOwner(record('https://example.com/x'), APPS)).toBeUndefined();
    expect(favoriteOwner(record('/apps/retired_app/crm_lead/record/1'), APPS)).toBeUndefined();
    expect(favoriteOwner({ type: 'nav', href: '/apps/crm/crm_lead' }, APPS)).toBeUndefined();
  });
});

describe('favoriteStarState', () => {
  it('reads none when the item is not starred', () => {
    expect(favoriteStarState(undefined, APPS, 'crm')).toEqual({ state: 'none' });
  });

  it('reads here in the owning app, whichever of its addresses either side spells', () => {
    expect(favoriteStarState(record('/apps/com.acme.crm/crm_lead/record/1'), APPS, 'crm')).toEqual({ state: 'here' });
    expect(favoriteStarState(record('/apps/crm/crm_lead/record/1'), APPS, 'com.acme.crm')).toEqual({ state: 'here' });
  });

  it('reads elsewhere in another app, naming the owner and the stored address', () => {
    expect(favoriteStarState(record('/apps/com.acme.crm/crm_lead/record/1'), APPS, 'sales')).toEqual({
      state: 'elsewhere',
      owner: CRM,
      href: '/apps/com.acme.crm/crm_lead/record/1',
    });
  });

  it('reads here for a favorite no app owns, in every app', () => {
    expect(favoriteStarState({ type: 'conversation', href: '/ai/c/abc' }, APPS, 'sales')).toEqual({ state: 'here' });
    expect(favoriteStarState(record('/apps/retired_app/x/record/1'), APPS, 'sales')).toEqual({ state: 'here' });
  });

  it('reads here off an app route, where there is no other app to name', () => {
    expect(favoriteStarState(record('/apps/crm/crm_lead/record/1'), APPS, undefined)).toEqual({ state: 'here' });
    expect(favoriteStarState(record('/apps/crm/crm_lead/record/1'), APPS, 'no_such_app')).toEqual({ state: 'here' });
  });
});

describe('navPinOwner: the app whose menu a starred menu item is in (objectstack#47342)', () => {
  const entry = (id: string) => ({ id, type: 'object', objectName: id });
  const crm = { ...CRM, navigation: [{ id: 'grp', type: 'group', children: [entry('nav_leads')] }] };
  const sales = { ...SALES, areas: [{ id: 'main', navigation: [entry('nav_quotes'), { id: 'nav_to_crm', type: 'url', url: '/apps/crm/crm_lead' }] }] };
  const apps = [crm, sales];

  it('is the app the pin records, whatever its address says', () => {
    expect(navPinOwner({ app: 'sales', navId: 'nav_to_crm', href: '/apps/crm/crm_lead' }, apps)).toEqual({ app: sales, segment: 'sales' });
  });

  it('is, for a pin stored without one, the app its address names, by package id or name', () => {
    expect(navPinOwner({ navId: 'nav_leads', href: '/apps/com.acme.crm/crm_lead' }, apps).app).toBe(crm);
    expect(navPinOwner({ navId: 'nav_quotes', href: '/apps/sales/quote' }, apps).app).toBe(sales);
  });

  it('is no app when the address names none, or names one whose menu lacks the entry another app has', () => {
    expect(navPinOwner({ navId: 'nav_leads', href: '' }, apps)).toEqual({ app: undefined, segment: undefined });
    expect(navPinOwner({ navId: 'nav_to_crm', href: '/apps/crm/crm_lead' }, apps)).toEqual({ app: undefined, segment: undefined });
  });

  it('CONTROL: an entry no app has any more stays its addressed app’s; an app that is gone keeps its segment', () => {
    expect(navPinOwner({ navId: 'nav_removed', href: '/apps/crm/old' }, apps).app).toBe(crm);
    expect(navPinOwner({ navId: 'nav_x', href: '/apps/retired/x' }, apps)).toEqual({ app: undefined, segment: 'retired' });
  });
});
