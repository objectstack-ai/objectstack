// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The console's first level on a phone, by address: the four pages that draw
 * the bottom bar (objectstack#35882, objectstack#46639).
 *
 * @module
 */

import { WORKBENCH_HOME_ROUTE } from '../console/workbench/workbenchApp.js';
import { isInboxPagePath } from '../views/inbox/inboxPageModel.js';

/** The three pages the bar's cells open. */
export type PhoneTab = 'home' | 'notifications' | 'approvals';

/** A first-level page: a cell's own, or `menu`, an app's menu page, which is no cell's. */
export type PhoneFirstLevel = PhoneTab | 'menu';

const HOME_ROUTE_PARTS = WORKBENCH_HOME_ROUTE.split('/');

/**
 * The first-level page at `pathname`: the platform home, an app's root (its
 * menu), the inbox page on any of its tabs, or the approvals inbox. The message
 * list (`sys_inbox_message`), where stored links still lead, stays under
 * Notifications. `null` for every other route, where the bar is not drawn.
 */
export function phoneTabOf(pathname: string): PhoneFirstLevel | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'apps' || !parts[1]) return null;
  if (parts.length === 2) return 'menu';
  const page = parts.slice(2);
  if (page.length === HOME_ROUTE_PARTS.length && HOME_ROUTE_PARTS.every((part, i) => page[i] === part)) return 'home';
  if (isInboxPagePath(pathname)) return 'notifications';
  if (page.length === 1 && page[0] === 'sys_inbox_message') return 'notifications';
  if (page.length === 2 && page[0] === 'system' && page[1] === 'approvals') return 'approvals';
  return null;
}

/** Does `pathname` draw the phone's bottom bar? */
export function isPhoneTabRoute(pathname: string): boolean {
  return phoneTabOf(pathname) !== null;
}
