---
'@object-ui/core': patch
'@object-ui/layout': patch
'@object-ui/app-shell': patch
---

fix(layout): a `url` menu entry that points at a server path (`/api/…`, `/_auth/…`, `/_account/…`) opens it with a full-page load in the same tab, as a button's `url` action does, instead of the console's 「页面不存在」

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone who opens a `type: 'url'` menu entry whose `url` is a rooted server path and that does not open in a new tab, such as the cloud sidebar's 组织设置 entry (`/api/v1/cloud/environments/production/detail`, a redirecting route): from the sidebar, the phone bottom bar, a page's `nav:menu` block, the design-mode menu, the ⌘K palette, the search results page, the account menu or a pinned favourite.

- **Before.** Those surfaces handed the path to the console's router, which resolved it inside the console's own routes and showed 「页面不存在」 (Page not found). A button `url` action with the same target already did a full-page load.
- **Now.** One rule decides it everywhere: `isServerPath`, a path that STARTS with `/api/`, `/_auth/` or `/_account/`. The action runner's `url` action and its `navigation` alias use it; `resolveHref` marks such an entry `server: true`; `NavTargetLink` draws a same-tab menu link as a plain `<a href>` for a server path and a router link otherwise, and the ⌘K palette and the account menu load the document on `server`.
- **Unchanged.** An in-console path still routes in-app. A `target: '_blank'` entry still opens in a new tab. An absolute URL still follows the scheme rules it did. A nav entry's href takes no `apiBase` prefix, as before: a served console is mounted by the server it talks to, so a rooted path is same-origin, and the console's dev server proxies these prefixes.
- **A fix in the action runner.** It read `/api/` anywhere in a rooted target, so a console route with `/api/` deeper in its path (`/apps/api/…`, an app named `api`) or in its query string (`/apps/x?next=/api/…`) made a `url` action do a full-page load of the console instead of an in-app move. It now routes in-app, like the same menu entry. Nothing is refused: every target that opened still opens, at the same address. No producer in this repository writes such a target.

New public surface (`Clause-②: yes (widening)`, nothing removed or narrowed):

- `@object-ui/core`: `isServerPath(url: unknown): boolean`.
- `@object-ui/layout`: `resolveHref` answers `ResolvedNavHref` (new exported type), with the new optional field `server?: true`; `NavTargetLink` and `NavTargetLinkProps`.
