---
'@objectstack/runtime': patch
'@objectstack/service-datasource': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-designer': patch
---

fix: the remaining first-party create paths say they are creates (createOnly), so a name the package already holds is refused instead of saved over

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator copying a permission set or a flow, adding a datasource in Setup, or an author creating a view, a shared view, a report, a dashboard from the design mode's Add menu item, a hook, an action, or an app from the bare Create app page.

- **Before:** these creates sent only the first-write pin (`If-None-Match: *` / `parentVersion: null`), which checks one lifecycle only. The two clone doors and the new datasource checked for a published row of the name, so a pending draft of that name in the landing package let the copy or datasource be published beside it, where the draft's later publish replaced it. The console creates checked for a pending draft, so over an item the package held published they wrote the new body as its draft, and the creates that publish at once (shared view, report, design-mode dashboard) then replaced the live item.
- **Now:** each of them also sends `createOnly: true`. The server refuses the save `409 METADATA_CONFLICT` and writes nothing when the package holds the name published or as a pending draft. The clone doors answer their own name-taken refusal, the datasource door its "Datasource 'X' already exists." refusal, and the console creates the Studio taken-name sentence, which names the identifier once and the holder's label when it has one. The bare Create app page says "An application with the identifier “X” already exists." Edits through the same helpers (share at once, public forms, in-place saves, a listed hook or action) still save over their item as before.
