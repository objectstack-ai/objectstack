---
'@object-ui/core': patch
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

feat(app-shell): a page address opens one of the page's own buttons; a hosted `/organizations?create=1` ends with the host's create dialog open

Clause-②: yes (widening)
Metadata-protocol: none

- **A link can open a page's button.** `/apps/APP/page/PAGE?runAction=NAME` draws the page and then opens what a press of the `element:button` whose inline action is named `NAME` would put in front of the person first: its parameter dialog or its confirmation. The address opens, it never runs: an action that asks nothing first (no `params` and no `confirmText` with text in the reader's language, judged by the runner's own test, now exported from `@object-ui/core` as `asksBeforeRunning`) answers nothing. The name then leaves the address, so Back and a reload do not open it again; each new address carries its own request. A name no drawn button carries, a button hidden by its `visibleWhen`, and a disabled button open nothing and show nothing beyond the page. The key is the reserved `runAction` the console already reads for an object list's declared deep link; only a page's own buttons are reachable this way, not actions declared on an object.
- **Hosted create-organization links open the dialog.** On a host that serves its own organizations page, an old `/organizations?create=1` link now arrives on that page with `?runAction=create_organization`, so the host's create button of that name opens its dialog. A host page without such a button simply draws. Self-hosted deployments keep the built-in organizations pages, unchanged.
