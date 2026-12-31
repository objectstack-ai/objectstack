// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which favorites a sidebar lists, and where a favorite stands against the apps
 * the member can open (objectstack#39946).
 *
 *  - a business app lists the favorites its own address names, and those whose
 *    address names no app (a conversation's `/ai…`); never another app's, nor
 *    one naming an app that does not resolve;
 *  - nav pins are never listed, and at most eight rows (what the workbench lists
 *    is `workbenchMenuFavorites`', objectstack#47342);
 *  - a favorite naming an app the member cannot open reads unavailable, once
 *    the app list has settled; one naming no app never does;
 *  - objectstack#39947: the 「全部收藏」 row ends a business app's section when the
 *    row cap hides some of its own or the member holds fifteen or more; the full
 *    list groups every content favorite by app, in the apps' order, the
 *    unavailable app's next and the unowned last.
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
// The source under test loads these on first use; their load is paid at collection.
import '@objectstack/formula/eval-permissions';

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
    expect(ids(sidebarContentFavorites(ALL, APPS, CRM))).toEqual([CRM_RECORD.id, CRM_BY_NAME.id, CONVERSATION.id]);
  });

  it('HR lists its view and the conversation, never CRM’s record', () => {
    expect(ids(sidebarContentFavorites(ALL, APPS, HR))).toEqual([HR_VIEW.id, CONVERSATION.id]);
  });

  it('a favorite naming an app that does not resolve belongs to no business app', () => {
    expect(favoriteBelongsToApp(GONE_APP, APPS, CRM)).toBe(false);
    expect(favoriteBelongsToApp(GONE_APP, APPS, HR)).toBe(false);
  });

  it('with no active app only the unowned are listed', () => {
    expect(ids(sidebarContentFavorites(ALL, APPS, undefined))).toEqual([CONVERSATION.id]);
  });
});

describe('sidebarContentFavorites: the row cap (objectstack#39946)', () => {
  it('at most eight rows, in the store’s order, no nav pin', () => {
    const many = Array.from({ length: 12 }, (_, i) => fav(`record:account:${i}`, 'record', `/apps/crm/account/record/${i}`));
    expect(SIDEBAR_FAVORITE_ROWS).toBe(8);
    expect(ids(sidebarContentFavorites([NAV_PIN, ...many], APPS, CRM))).toEqual(ids(many.slice(0, 8)));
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

  it('a business app: when the row cap hides some of the favorites it lists', () => {
    const nine = crmRecords(SIDEBAR_FAVORITE_ROWS + 1);
    expect(allFavoritesEntryShown(nine, APPS, CRM)).toBe(true);
    // CONTROL: eight of its own all fit; the ninth in another app is not hidden here.
    expect(allFavoritesEntryShown([...crmRecords(SIDEBAR_FAVORITE_ROWS), HR_VIEW], APPS, CRM)).toBe(false);
  });

  it('a business app: from fifteen content favorites on, wherever they belong', () => {
    const fifteen = [...crmRecords(2), ...hrRecords(ALL_FAVORITES_ENTRY_FROM - 2)];
    expect(ALL_FAVORITES_ENTRY_FROM).toBe(15);
    expect(allFavoritesEntryShown(fifteen, APPS, CRM)).toBe(true);
    // CONTROL: fourteen, one of them CRM's; a nav pin never counts.
    expect(allFavoritesEntryShown([...fifteen.slice(1), NAV_PIN], APPS, CRM)).toBe(false);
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

  it('a nav pin is grouped where the caller’s reading places it, and only then (objectstack#47342)', () => {
    const groups = groupFavoritesByApp([HR_VIEW, NAV_PIN], APPS, true, () => ({ app: CRM, unavailable: false }));
    expect(groups.map((g) => [g.app?.name, ids(g.items)])).toEqual([
      ['crm', [NAV_PIN.id]],
      ['hr', [HR_VIEW.id]],
    ]);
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
