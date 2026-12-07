---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the console's create-app page, the new-package dialog's app step and New dataset refuse a name their package already holds, instead of overwriting it

Clause-②: no
Metadata-protocol: none

Who sees it: an author creating an app from the console's create-app page or from the new-package dialog with "Also create an app" ticked, and an author creating a dataset with New dataset (Studio's widget inspector, the report builder, a dashboard widget in the app's design mode).

- **Before:** these creates sent only the first-write pin (`If-None-Match: *`). The pin only checks for a pending draft, so a create over an app or dataset that the package already held published, with no pending draft, saved the new body as that item's draft. The create-app page, the app step and the design-mode New dataset then published it, replacing the live item.
- **Now:** each create also sends `createOnly: true` (`?createOnly=true`). The server refuses the save `409 METADATA_CONFLICT` and writes nothing when the package holds the name published or as a pending draft. The create-app page and the app step show the Studio taken-name sentence ("This package already has an item of type Application with the identifier “field_ops”: Field Operations. Open it, or choose another identifier."), naming the label of the app that holds the name. New dataset shows its own "A dataset with the identifier … already exists" sentence. Nothing is published. An item with the same name in another package is still allowed.
- **The taken-name sentence names the identifier once.** Where the item that holds the name has no label of its own, every Studio create's taken-name sentence now says only the identifier ("This package already has an item of type Application with the identifier “field_ops”. Open it, or choose another identifier."), instead of repeating it in the label slot ("…“field_ops”: field_ops."). `@object-ui/i18n` adds the four no-label sentences (`engine.studio.create.takenNoLabel`, `engine.studio.access.createTakenNoLabel`, `engine.studio.data.createTakenNoLabel`, `engine.studio.auto.createTakenNoLabel`) in English and Chinese.
