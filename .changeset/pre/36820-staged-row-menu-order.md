---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): in design mode, a grid's row menus preview the staged record action order, as the record header does

Clause-②: yes (widening) — new exports only: `StagedActionLayoutProvider`, `useStagedActionLayout` and the types `StagedActionLayout`, `StagedActionLayouts`, `StagedActionLayoutProviderProps` on `@object-ui/plugin-grid`, and the same five on its new side-effect-free subpath `@object-ui/plugin-grid/core` (a new `./core` entry in the `exports` map); nothing removed or renamed
Metadata-protocol: none

An administrator who rearranges an object's record actions in the Console's design mode saw the staged order in the record header at once, while the grid's row "⋮" menu and its right-click menu kept the saved order until the change was saved. Both row menus now list in the staged order while the change is staged, and go back to the saved order when it is cancelled.

`@object-ui/plugin-grid` (and its side-effect-free `@object-ui/plugin-grid/core` subpath, which registers nothing and reaches no grid renderer) exports `StagedActionLayoutProvider`, a context a host fills with the arrangements it has staged, by object name, and `useStagedActionLayout(objectName)`, which reads one. The grid reads the staged arrangement ahead of the object's served `actionLayout.record`. A staged value replaces the served one whole, as the record header reads it. With no provider, or nothing staged for the object, the grid lists by the served arrangement exactly as before. The Console mounts the provider once around its pages, fed by the design mode's staged changes, so every grid under it (list pages, related lists, split panes) previews the same order. The Console imports it from the `/core` subpath, so the grid itself stays out of the first load. The package's ESM build now emits `dist/index.js` and `dist/core.js` from one pass with one file per source module, so both entries share the one context; the UMD build is unchanged.
