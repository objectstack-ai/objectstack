/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a click may navigate to, and how.
 *
 * This is the one answer, shared by every caller that turns an authored or
 * served target into a user-click navigation (objectui#12191, ruling A+):
 *
 * - the action runner: a `type: 'url'` action, its `navigation` alias (which is
 *   how an `element:button` CTA reaches it) and `onSuccess.navigate`;
 * - app-shell's entitlement CTA, `resolveCtaHref`.
 *
 * ⛔ No caller keeps a scheme list of its own. A second list is how the runner
 * came to refuse the `mailto:` target the CTA already admitted, so a mail button
 * the spec accepts published cleanly and then failed at click.
 *
 * The admitted set is closed:
 *
 * - `'web'`: `http://` or `https://`. It leaves the app. The caller's `openIn`
 *   decides the tab.
 * - `'mail'`: `mailto:`. It leaves the app IN PLACE: never a new tab, and
 *   `openIn` is not consulted. The mail client opens and the page stays.
 * - `'path'`: an in-app relative path, `/…` or `./…`.
 *
 * Everything else answers `null` and is refused: `javascript:`, `data:`, `tel:`
 * (not admitted: no measured producer) and every other scheme, and a
 * protocol-relative `//host`. Two other spellings of `//host` are refused with
 * it, because the browser's URL parser reads them as `//host`: a backslash in
 * second place (`/` then a backslash, then `host`), and any target that holds an
 * ASCII tab, line feed or carriage return, since the parser deletes those three
 * before it reads anything.
 *
 * Scheme names compare case-insensitively, as the URL parser compares them.
 */
export type NavigationTargetKind = 'web' | 'mail' | 'path';

export function classifyNavigationTarget(url: unknown): NavigationTargetKind | null {
  if (typeof url !== 'string' || /[\t\n\r]/.test(url)) return null;
  if (/^https?:\/\//i.test(url)) return 'web';
  if (/^mailto:/i.test(url)) return 'mail';
  if (url.startsWith('./')) return 'path';
  if (url.startsWith('/') && url[1] !== '/' && url[1] !== '\\') return 'path';
  return null;
}

/**
 * The rooted paths the SERVER answers, not the console's router: `/api/…`,
 * `/_auth/…` and `/_account/…`.
 *
 * A click on one must be a full-page load in the same tab. Handed to the
 * in-app router instead, it resolves inside the console's own routes and
 * lands on 「页面不存在」 (objectstack#40204), and a redirecting route such as
 * better-auth's `/api/v1/auth/sign-in/social` never gets to issue its 302.
 *
 * This is the one rule, shared by every navigator that can be handed such a
 * path (objectstack#40204):
 *
 * - the action runner's `type: 'url'` action and its `navigation` alias
 *   (`navigateTo`), which also uses it to decide when to prefix `apiBase`;
 * - `@object-ui/layout`'s `resolveHref`, case `url` (its `server` answer), and
 *   `NavTargetLink`, the same-tab link every menu surface draws with: the
 *   sidebar row, the phone bottom bar, the `nav:menu` block, the design-mode
 *   menu, the search results page and the favourites rows; the ⌘K palette and
 *   the account menu read `server` and load the document.
 *
 * ⛔ No navigator keeps a server-path list of its own: two lists are how a nav
 * entry and a button with the same target came to behave differently.
 *
 * Only a ROOTED path counts: `/api/…` deeper in a path (`/apps/api/…`, an app
 * named `api`) or in a query string (`/apps/x?next=/api/…`) is a console route.
 */
export function isServerPath(url: unknown): boolean {
  return typeof url === 'string' && /^\/(api|_auth|_account)\//.test(url);
}
