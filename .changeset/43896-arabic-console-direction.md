---
'@object-ui/components': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/plugin-charts': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-view': patch
---

fix(ui): dialogs, selects, tabs, menus, the phone back arrow and `US$` read right to left in Arabic

Clause-②: yes (widening)
Metadata-protocol: none

In the Arabic console:

- The close button of a dialog and a side sheet sits at the end of the title's line. It covered the title's first word.
- Select fields, tabs with everything inside them, menus, sub-menus, radio groups and sliders read right to left, and the arrow keys move the way the page reads. A language change reaches them without a reload.
- The back arrow in the phone headers of a list, a record and the comments page points right.
- A money value and a money field show `US$`, not `$US`, and so for every symbol that starts with Latin letters (`CA$`, `CN¥`). The text on screen holds one invisible left-to-right mark after the symbol; stored values, exports and the cell copy do not.

A left-to-right console looks the same as before.

`@object-ui/components` exports `TextDirectionProvider`. An app that mounts its own `I18nProvider` puts it once, right inside that provider; without it the Radix controls stay left to right, as before.

`@object-ui/core` and `@object-ui/i18n` export `keepCurrencySymbolOrder(text)`, for code that formats money with `Intl` itself. `formatDisplayNumber` and `formatCurrency` already apply it, and it changes right-to-left money text only.
