---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the workbench's 「All apps」 panel, and 「Start with a template」 retired

Clause-②: no
Metadata-protocol: none

- **「All apps」 opens its own panel.** The workbench Dock's 「All apps」 tile now opens a panel of every app the person may open: a popover from 768 px up, a bottom sheet on a phone. A search field sits on top and matches as the app switcher's search does. Product apps come first, as tiles; the platform's own apps (Setup, Studio) follow under 「Platform」; the workbench itself is never listed. A viewer who may add apps sees 「New blank app」 and 「Install from Marketplace」 at the bottom. On desktop, focus lands in the search field; the arrow keys move through the tiles, Enter opens and Escape closes. The tile no longer opens the command palette, and it is drawn whether or not a palette is mounted.
- **「Start with a template」 is gone.** It opened the same marketplace page as the marketplace entry, under a second name. The app switcher's 「Add app」 submenu, the workbench's add doors and the no-apps empty state now offer 「New blank app」 and 「Install from Marketplace」 only, and the no-apps Home's builder chip reads 「Install from Marketplace」. The empty-state sentence no longer mentions templates.
- **Translation keys.** The marketplace entry and its no-marketplace hint read the new `home.marketplace.install` and `home.marketplace.disabled`, in all ten packs; `workbench.allApps.platform` is new. The released `home.template.title` and `home.template.marketplaceDisabled` stay in every pack with their values unchanged, but nothing reads them any more.
