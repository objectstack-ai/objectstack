---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): on a package Studio customizes, the read-only reason says edits are saved as a customization; an installed app's item page links to the console's design mode; the object header and a field's group show the translation readers see

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an administrator customizing an installed (read-only) package in Studio, in particular in a console language other than the package's source language.

- **The read-only reason says where an edit goes.** On a read-only package that Studio customizes (listed, not a kernel package, the customization door open to this caller), the package switcher's lock, the package Overview's access chip and Pending tab, and the Data pillar's item-header chip on an object that takes a customization say that changes are saved as this environment's customization and the package stays as installed. A kernel package, or any package while the customization door is walled off for the caller, keeps the read-only reason. On such a package with no customization yet, Overview's greyed revert says there is nothing to revert.
- **An installed app links to its design mode.** Under Studio's All metadata, an app of a read-only package reads 可定制 Customizable while the item page saves nothing; the page now says the app's menu and page layout are customized in the app's design mode, and links there: the app opens with the mode on, and the mode's × goes back to the Studio page. No link on a phone, for an app the console does not serve, or behind a walled customization door; those keep the read-only package banner.
- **Translated labels beside the source text.** Studio keeps showing and editing a package's source text; where the app's translation bundle translates it for the reader's language, the Data pillar's object header shows the translation after the source label, and the field inspector says what readers see for the field's group, as it already does for the display name. How translations resolve is unchanged.
- `@object-ui/i18n` `studio` namespace (en, zh): new keys `engine.studio.pkg.customizableHint`, `engine.studio.shownTranslated`, `engine.edit.appDesignModeHint`, `engine.edit.appDesignModeOpen`.
