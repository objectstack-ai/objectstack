// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The home menu's entries (objectstack#46560): the console's three, then the app's, none twice. */

import { describe, expect, it } from 'vitest';
import type { NavigationArea, NavigationItem } from '@object-ui/types';
import { configurableHomeEntries, fixedHomeEntries, menuCount } from '../workbenchHomeMenuModel';

const labels = { home: 'Home', notifications: 'Notifications', approvals: 'Approvals' };
const fixed = (unread: number, approvals: number | null) =>
  fixedHomeEntries({ segment: 'com.objectstack.workbench', labels, unread, approvals }).map((e) => [
    e.label,
    e.badge,
    e.badgeVariant,
  ]);

const HOME = { id: 'nav_workbench_home', type: 'component', label: 'Home', componentRef: 'workbench:home' };
const APPROVALS = { id: 'my_approvals', type: 'component', label: 'To sign', componentRef: 'approvals:inbox' };
const INBOX = { id: 'my_inbox', type: 'url', label: 'Inbox', url: '/apps/workbench/inbox' };
const TASKS = { id: 'nav_workbench_tasks', type: 'object', label: 'Tasks', objectName: 'sys_task' };
const items = (...list: unknown[]) => list as NavigationItem[];

describe('fixedHomeEntries', () => {
  it('Home, Notifications, Approvals, each count on its own entry and never added up', () => {
    expect(fixed(3, 2)).toEqual([
      ['Home', undefined, undefined],
      ['Notifications', '3', 'secondary'],
      ['Approvals', '2', 'destructive'],
    ]);
  });

  it('no approvals entry where approvals are not served', () => {
    expect(fixed(0, null).map(([label]) => label)).toEqual(['Home', 'Notifications']);
  });

  it('sorts before any entry an override orders first', () => {
    const last = fixedHomeEntries({ segment: 'w', labels, unread: 0, approvals: 0 }).at(-1)!;
    expect(last.order).toBeLessThan(-1_000_000);
  });

  it('draws no zero, and caps a long count', () => {
    expect([menuCount(0), menuCount(99), menuCount(100)]).toEqual([undefined, '99', '99+']);
  });
});

describe('configurableHomeEntries', () => {
  it('leaves out what a fixed entry opens already, under any id or label', () => {
    expect(configurableHomeEntries(items(HOME, APPROVALS, INBOX, TASKS), []).map((e) => e.id)).toEqual([TASKS.id]);
  });

  it('judges by what an entry opens: a fixed id pointed elsewhere stays, under an id of its own', () => {
    const own = { id: HOME.id, type: 'url', label: 'Portal', url: '/apps/crm/page/portal' };
    const list = { id: 'nav_workbench_approvals', type: 'object', label: 'To sign', objectName: 'contract' };
    const kept = configurableHomeEntries(items(own, list, TASKS, { ...own, label: 'Portal 2' }), []);
    expect(kept.map((e) => e.label)).toEqual(['Portal', 'To sign', 'Tasks', 'Portal 2']);
    expect(new Set(kept.map((e) => e.id)).size).toBe(kept.length);
    const taken = fixedHomeEntries({ segment: 'w', labels, unread: 0, approvals: 0 }).map((e) => e.id);
    expect(kept.filter((e) => taken.includes(e.id))).toEqual([]);
  });

  it.each([
    ['/apps/com.objectstack.workbench/component/workbench/home', false],
    ['/apps/com.objectstack.workbench', false],
    ['/apps/workbench/', false],
    ['/apps/workbench/system/approvals', false],
    ['/apps/crm/component/approvals/inbox', false],
    ['/apps/crm', true],
    ['/apps/workbench/inbox/activity', true],
    ['/apps/workbench/system/approvals?status=approved', true],
  ])('a link to %s is kept: %s', (url, stays) => {
    expect(configurableHomeEntries(items({ id: 'x', type: 'url', label: 'X', url }), [])).toHaveLength(stays ? 1 : 0);
  });

  it('looks inside groups, and drops a group left with nothing', () => {
    const nav = items(
      { id: 'g1', type: 'group', label: 'One', children: [HOME] },
      { id: 'g2', type: 'group', label: 'Two', children: [APPROVALS, TASKS] },
    );
    expect(configurableHomeEntries(nav, [])).toMatchObject([{ id: 'g2', children: [{ id: TASKS.id }] }]);
  });

  it('an override with several areas shows each as a group; with one, its entries', () => {
    const areas = [
      { id: 'a', label: 'Day', navigation: items(HOME, TASKS) },
      { id: 'b', label: 'Other', navigation: items(INBOX) },
    ] as NavigationArea[];
    expect(configurableHomeEntries([], areas)).toMatchObject([{ id: 'a', type: 'group', children: [{ id: TASKS.id }] }]);
    expect(configurableHomeEntries([], areas.slice(0, 1)).map((e) => e.id)).toEqual([TASKS.id]);
  });
});
