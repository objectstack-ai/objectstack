// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which favorites a sidebar lists, and where a favorite stands against the apps
 * the member can open (objectstack#39946).
 *
 *  - a business app lists the favorites its own address names, and those whose
 *    address names no app (a conversation's `/ai…`); never another app's, nor
 *    one naming an app that does not resolve;
 *  - the workbench lists every app's; nav pins are never listed; at most eight;
 *  - a favorite naming an app the member cannot open reads unavailable, once
 *    the app list has settled; one naming no app never does;
 *  - objectstack#39947: the 「全部收藏」 row ends the workbench's section whenever
 *    there is a content favorite, and a business app's when the row cap hides
 *    some of its own or the member holds fifteen or more; the full list groups
 *    every content favorite by app, in the apps' order, the unavailable app's
 *    next and the unowned last.
 */

import { describe, expect, it } from 'vitest';
import type { FavoriteItem } from '../../context/FavoritesProvider';
import {
  ALL_FAVORITES_ENTRY_FROM,
  SIDEBAR_FAVORITE_ROWS,
  allFavoritesEntryShown,
  favoriteAppReading,
  favoriteBelongsToApp,
  groupFavoritesByApp,
  sidebarContentFavorites,
} from '../sidebarContentFavorites';

const CRM = { name: 'crm', _packageId: 'com.acme.crm' };
const HR = { name: 'hr' };
const WORKBENCH = { name: 'workbench', _packageId: 'com.objectstack.workbench' };
const APPS = [WORKBENCH, CRM, HR];

const fav = (id: string, type: FavoriteItem['type'], href: string): FavoriteItem => ({
  id,
  type,
  href,
  label: id,
  favoritedAt: '2026-12-01T00:00:00.000Z',
});

const CRM_RECORD = fav('record:account:1', 'record', '/apps/com.acme.crm/account/record/1');
const CRM_BY_NAME = fav('object:lead', 'object', '/apps/crm/lead');
const HR_VIEW = fav('view:employee:all', 'view', '/apps/hr/employee?view=all');
const CONVERSATION = fav('conversation:c1', 'conversation', '/ai/c1');
const GONE_APP = fav('dashboard:old', 'dashboard', '/apps/retired/dashboard/old');
const NAV_PIN = fav('nav:crm:leads', 'nav', '/apps/crm/lead');
const ALL = [CRM_RECORD, CRM_BY_NAME, HR_VIEW, CONVERSATION, GONE_APP, NAV_PIN];

const ids = (items: FavoriteItem[]) => items.map((f) => f.id);

describe('sidebarContentFavorites: a business app lists its own (objectstack#39946)', () => {
  it('CRM lists what its address names (package id or name) and the unowned conversation', () => {
    expect(ids(sidebarContentFavorites(ALL, APPS, CRM, false))).toEqual([CRM_RECORD.id, CRM_BY_NAME.id, CONVERSATION.id]);
  });

  it('HR lists its view and the conversation, never CRM’s record', () => {
    expect(ids(sidebarContentFavorites(ALL, APPS, HR, false))).toEqual([HR_VIEW.id, CONVERSATION.id]);
  });

  it('a favorite naming an app that does not resolve belongs to no business app', () => {
    expect(favoriteBelongsToApp(GONE_APP, APPS, CRM)).toBe(false);
    expect(favoriteBelongsToApp(GONE_APP, APPS, HR)).toBe(false);
  });

  it('with no active app only the unowned are listed', () => {
    expect(ids(sidebarContentFavorites(ALL, APPS, undefined, false))).toEqual([CONVERSATION.id]);
  });
});

describe('sidebarContentFavorites: the workbench aggregates (objectstack#39946)', () => {
  it('every app’s favorites, in the store’s order, the gone app’s included, no nav pin', () => {
    expect(ids(sidebarContentFavorites(ALL, APPS, WORKBENCH, true))).toEqual([
      CRM_RECORD.id,
      CRM_BY_NAME.id,
      HR_VIEW.id,
      CONVERSATION.id,
      GONE_APP.id,
    ]);
  });

  it('at most eight rows, business app and workbench alike', () => {
    const many = Array.from({ length: 12 }, (_, i) => fav(`record:account:${i}`, 'record', `/apps/crm/account/record/${i}`));
    expect(SIDEBAR_FAVORITE_ROWS).toBe(8);
    expect(sidebarContentFavorites(many, APPS, WORKBENCH, true)).toHaveLength(8);
    expect(ids(sidebarContentFavorites(many, APPS, CRM, false))).toEqual(ids(many.slice(0, 8)));
  });
});

describe('favoriteAppReading: an app the member can no longer open (objectstack#39946)', () => {
  it('a favorite of an app in the list reads that app, available', () => {
    expect(favoriteAppReading(CRM_RECORD, APPS, true)).toEqual({ app: CRM, unavailable: false });
  });

  it('a favorite naming an app not in the list reads unavailable once the list settled', () => {
    expect(favoriteAppReading(GONE_APP, APPS, true)).toEqual({ app: undefined, unavailable: true });
  });

  it('CONTROL: before the list settles nothing reads unavailable', () => {
    expect(favoriteAppReading(GONE_APP, [], false)).toEqual({ app: undefined, unavailable: false });
  });

  it('CONTROL: a favorite naming no app is unowned, never unavailable', () => {
    expect(favoriteAppReading(CONVERSATION, APPS, true)).toEqual({ app: undefined, unavailable: false });
    expect(favoriteAppReading(NAV_PIN, [], true)).toEqual({ app: undefined, unavailable: false });
  });
});

describe('allFavoritesEntryShown: when the section ends with 「全部收藏」 (objectstack#39947)', () => {
  const crmRecords = (n: number) =>
    Array.from({ length: n }, (_, i) => fav(`record:account:${i}`, 'record', `/apps/crm/account/record/${i}`));
  const hrRecords = (n: number) =>
    Array.from({ length: n }, (_, i) => fav(`record:employee:${i}`, 'record', `/apps/hr/employee/record/${i}`));

  it('the workbench: whenever there is a content favorite', () => {
    expect(allFavoritesEntryShown([CONVERSATION], APPS, WORKBENCH, true)).toBe(true);
    // CONTROL: no content favorite (a nav pin is the menu's), no row.
    expect(allFavoritesEntryShown([NAV_PIN], APPS, WORKBENCH, true)).toBe(false);
    expect(allFavoritesEntryShown([], APPS, WORKBENCH, true)).toBe(false);
  });

  it('a business app: when the row cap hides some of the favorites it lists', () => {
    const nine = crmRecords(SIDEBAR_FAVORITE_ROWS + 1);
    expect(allFavoritesEntryShown(nine, APPS, CRM, false)).toBe(true);
    // CONTROL: eight of its own all fit; the ninth in another app is not hidden here.
    expect(allFavoritesEntryShown([...crmRecords(SIDEBAR_FAVORITE_ROWS), HR_VIEW], APPS, CRM, false)).toBe(false);
  });

  it('a business app: from fifteen content favorites on, wherever they belong', () => {
    const fifteen = [...crmRecords(2), ...hrRecords(ALL_FAVORITES_ENTRY_FROM - 2)];
    expect(ALL_FAVORITES_ENTRY_FROM).toBe(15);
    expect(allFavoritesEntryShown(fifteen, APPS, CRM, false)).toBe(true);
    // CONTROL: fourteen, one of them CRM's; a nav pin never counts.
    expect(allFavoritesEntryShown([...fifteen.slice(1), NAV_PIN], APPS, CRM, false)).toBe(false);
  });
});

describe('groupFavoritesByApp: the full list, grouped by app (objectstack#39947)', () => {
  const HR_RECORD = fav('record:employee:7', 'record', '/apps/hr/employee/record/7');
  const WORKBENCH_TASK = fav('record:task:3', 'record', '/apps/com.objectstack.workbench/task/record/3');

  it('groups in the apps’ order, each in the store’s order; the unavailable app’s next, the unowned last; no nav pin', () => {
    const groups = groupFavoritesByApp(
      [CONVERSATION, HR_VIEW, CRM_RECORD, GONE_APP, NAV_PIN, HR_RECORD, CRM_BY_NAME, WORKBENCH_TASK],
      APPS,
      true,
    );
    expect(groups.map((g) => [g.app?.name ?? (g.unavailable ? 'unavailable' : 'unowned'), ids(g.items)])).toEqual([
      ['workbench', [WORKBENCH_TASK.id]],
      ['crm', [CRM_RECORD.id, CRM_BY_NAME.id]],
      ['hr', [HR_VIEW.id, HR_RECORD.id]],
      ['unavailable', [GONE_APP.id]],
      ['unowned', [CONVERSATION.id]],
    ]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length);
  });

  it('an app with no favorite draws no group', () => {
    expect(groupFavoritesByApp([HR_VIEW], APPS, true).map((g) => g.app)).toEqual([HR]);
  });

  it('CONTROL: before the app list settles, an unresolved app’s favorite is not called unavailable', () => {
    const groups = groupFavoritesByApp([GONE_APP], [], false);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ app: undefined, unavailable: false });
  });
});
