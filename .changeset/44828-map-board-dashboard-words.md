---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-map': patch
'@object-ui/plugin-timeline': patch
'@object-ui/plugin-tree': patch
'@object-ui/react': patch
---

fix(console): the map, the board and the dashboard widgets speak the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

Texts these views wrote in English for everyone now come from the language packs, in every language the console ships. English reads as before, and a component used without a language provider keeps its English.

- **Map.** The search box, the location button and its messages, the record details of a phone, the edit and delete links, the count on a cluster, the loading line, and the names MapLibre gives its own zoom, compass and close buttons. The loading line now ends in `…` instead of three dots. A refused location request shows the pack's sentence instead of the browser's English one, and a language switch leaves the map where the reader left it.
- **Board.** The "Full" badge of a lane over its limit, the board's name for a screen reader, and a failed load.
- **Dashboard.** The loading line of a metric, a failed read that gave no message, the pivot table's refusal of an aggregation it does not compute, what a screen reader hears on its cells, and the default title of a drill drawer.
- **Timeline and tree.** The timeline's loading, failure and pull-to-refresh lines and its drawer title; the name of a tree row's expand button.
- **App shell.** The notices of a menu item whose action could not run, the screen for a component nothing registered, and the details a page builder reads on a block of an unknown type.
- **Studio.** The Related tab, in Chinese. Studio itself speaks English and Chinese, so other languages read English there, as in the rest of Studio.

Nothing to migrate.
