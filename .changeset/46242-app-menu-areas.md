---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the app menu shows an app's areas under its name

Clause-②: yes (widening) — widened faces: one new key, `layout.appSwitcher.areasOf`, in `@object-ui/i18n` (its TranslationKeys and all eleven locale packs), and an optional second argument, `href`, of `confirmUnsavedLeave` in `@object-ui/app-shell`
Metadata-protocol: none

**An app that declares `areas` loses the list of areas above its menu in the Console's sidebar.** They stand in the app menu instead, as a grid under the app's name, and the first row reads *App / Area*. It applies to an app of which the person sees two or more areas; another app's sidebar is as before. Where the menu offers an app with areas, every app gets two things from it: a line above Setup, and the menu opening under a resting mouse.

- Pressing an area opens the page last open in it, in this browser, for this person and organization; else the first entry they can open. Before, it changed the menu and left the page.
- Another app's areas open in place from the arrow at the end of its row, and pressing the row opens the area last used there. The menu's search finds areas by name.
- Where the menu offers an app with areas, it also opens when a mouse rests on the first row. Not in the design mode, not while a field is typed in, and never by touch.
- On a phone the sheet that switches apps lists the areas too, and pressing one opens the app's menu page in that area. The app's menu page shows the area last used, else the area of the app's `landing`, else the first.
- The area of a page is judged by the entries the person sees, so a hidden entry with the same address no longer claims it.

A host that draws `UnifiedSidebar` without `railOverlay` has no such menu and keeps the list above the menu.

In the two Chinese packs an area is now called 模块 / 模組 in the menu, `sidebar.area` included, which read 区域 / 區域.

The headings *Area* and *Starred* in the sidebar take the colour of the menu's group headings.
