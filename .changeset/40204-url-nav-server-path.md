---
'@object-ui/core': patch
'@object-ui/layout': patch
---

fix(layout): a `url` menu entry that points at a server path (`/api/…`, `/_auth/…`, `/_account/…`) opens it with a full-page load in the same tab, as a button's `url` action does, instead of the console's 「页面不存在」

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who clicks a sidebar entry, or a phone bottom-bar tab, of `type: 'url'` whose `url` is a rooted server path and that does not open in a new tab, such as the cloud sidebar's 组织设置 entry (`/api/v1/cloud/environments/production/detail`, a redirecting route).

- **Before.** The entry drew a router link, so the console resolved the server path inside its own routes and showed 「页面不存在」 (Page not found). A button `url` action with the same target already did a full-page load.
- **Now.** One rule decides it for both: `isServerPath` (new export of `@object-ui/core`) answers true for a path that starts with `/api/`, `/_auth/` or `/_account/`. The action runner's `url` action and its `navigation` alias use it, and so does `resolveHref` in `@object-ui/layout`, which marks such an entry `server: true` (new optional field on its answer, typed `ResolvedNavHref`); the sidebar row and the bottom bar draw a marked entry as a plain link.
- **Unchanged.** An in-console path still routes in-app. A `target: '_blank'` entry still opens in a new tab. An absolute URL still follows the scheme rules it did.
- **One narrowing in the action runner.** A rooted path with `/api/` deeper in it (`/apps/api/…`, an app named `api`) used to make a `url` action do a full-page load; it is a console route, and now routes in-app like the same menu entry. No producer in this repository writes such a target.
