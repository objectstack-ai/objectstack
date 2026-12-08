---
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

feat(app-shell): a page address opens one of the page's own buttons; a hosted `/organizations?create=1` ends with the host's create dialog open

Clause-②: yes (widening)
Metadata-protocol: none

- **A link can open a page's button.** `/apps/APP/page/PAGE?runAction=NAME` draws the page and then opens the `element:button` whose inline action is named `NAME` once, exactly as a press would (its parameter dialog or its confirmation). The name then leaves the address, so Back and a reload do not open it again. A name no drawn button carries, a button hidden by its `visibleWhen`, and a disabled button open nothing and show nothing beyond the page. The key is the reserved `runAction` the console already reads for an object list's declared deep link; only a page's own buttons are reachable this way, not actions declared on an object.
- **Hosted create-organization links open the dialog.** On a host that serves its own organizations page, an old `/organizations?create=1` link now arrives on that page with `?runAction=create_organization`, so the host's create button of that name opens its dialog. A host page without such a button simply draws. Self-hosted deployments keep the built-in organizations pages, unchanged.
