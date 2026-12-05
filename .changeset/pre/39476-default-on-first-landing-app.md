---
'@objectstack/core': minor
'@objectstack/plugin-hono-server': minor
'@object-ui/app-shell': minor
'@object-ui/console': minor
'@object-ui/permissions': minor
'@objectstack/spec': patch
'@object-ui/i18n': patch
---

feat(security, console): a permission set's `default_on` app is where its holders land on their first sign-in

Clause-②: yes (widening) — one new optional member, `tabPermissions?`, on `@object-ui/permissions`' published `PermissionContextValue` (the caller's merged app tab map from `/auth/me/permissions`, handed on verbatim; absent means no answer); beside it, one new optional third argument on `resolveDesktopHomePath(apps, lastApp, tabPermissions?)` in `@object-ui/app-shell`, a private package; no response field, no key and no accepted value is added; nothing is removed or narrowed
Metadata-protocol: semantic

`tabPermissions: { APP: 'default_on' }` on a permission set now means something: the holders of that set land in APP when they sign in with no last-used app. Before, the value was accepted, merged and served, and changed nothing.

- **Merge order.** The caller's held sets merge one app's values by rank, highest wins, and the rank is now `hidden` < `default_off` < `visible` < `default_on` (it was `hidden` < `default_off` < `default_on` < `visible`). A baseline set that only shows an app no longer erases another held set's `default_on` for it. The same order applies in the execution context (`ExecutionContext.tabPermissions`), in `GET /api/v1/auth/me/permissions` (`tabPermissions`) and in `GET /api/v1/me/apps`, where only `hidden` drops an app, as before.
- **Desktop landing order** (the `/` redirect and every Home affordance, from 768 px up): the last-used app; else the first app of the served list whose merged value is `default_on`; else the app declaring `isDefault: true`; else the first product app; else `/home`. Several `default_on` apps resolve to the first in served order. A `default_on` app the user's sets hide, or that is hidden or switched off, is skipped.
- The phone layout is unchanged and does not read `default_on`. `default_off` still behaves like `visible`.

Upgrade note: a user who holds a permission set marking an app `default_on` and has no last-used app now opens that app on sign-in, ahead of the app that declares `isDefault: true`; a user with a last-used app is not moved. `GET /api/v1/auth/me/permissions` now reports `default_on` for an app where one held set says `default_on` and another says `visible` (it reported `visible`). To keep the old landing, change the value to `visible` on the set; nothing stored needs migrating.
