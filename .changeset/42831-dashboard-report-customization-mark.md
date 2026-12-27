---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): a customized dashboard or report is marked and can be restored; a packaged item with no package named is read-only

Clause-②: yes (widening)
Metadata-protocol: none

A dashboard or report that an installed app ships and this deployment customized now says so in its own page's header, to the people who may design it, in design mode and out of it: "Overrides PACKAGE". Pressing the mark offers "Restore package original", which deletes the customization (and its unpublished draft) and serves the shipped item again. The confirmation says when a draft goes too, and says one may where it could not be read. Before, only a list view had a mark and a Restore. A customized dashboard or report looked like the shipped one, and the app page had no way back to it.

An item that a package ships, opened at an address that names no package (`/studio/~all/metadata/TYPE/NAME`), is now read-only: it names the package that ships it and links to the item there, where a change is saved as this deployment's customization. Before, that page showed "Writable", an enabled Save and a "Reset overlay" button. Both sent a request that named no package, and the server refused both with `403 NOT_OVERRIDABLE`. A customized item carries the mark on this page too, and its Restore names the customization package. A change stored before customizations had a package of their own names the command that moves it, `os migrate packageless-overlays --apply`. This holds for the types a package's item can be customized on: views, dashboards, reports, translations and email templates. A view container keeps its Save, which the server accepts with no package named. No metadata changed. Nothing to migrate.

`@object-ui/i18n` gains six pack keys: `engine.edit.packagedReadOnlyHint`, `engine.edit.packagedReadOnlyCustomize`, `engine.edit.packagedReadOnlyMigrate`, `engine.edit.packagedReadOnlyOpen`, `engine.edit.unpublishedChangesReadOnly` and `engine.studio.customize.restoreDraftUnknown`.
