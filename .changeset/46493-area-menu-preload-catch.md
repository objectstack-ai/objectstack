---
'@object-ui/app-shell': patch
---

fix(app-shell): the app menu's design-mode preload answers its own failed load

Clause-②: no
Metadata-protocol: none

As the design mode starts, the app menu preloads its panel of areas so the
first press opens it at once. That preload is best effort: when the chunk does
not arrive, it no longer leaves an unhandled promise rejection in the browser.
The panel's own lazy load, made when the panel is drawn, still reports a real
failure there.
