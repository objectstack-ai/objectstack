---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the object designer's folded tabs are called More, and the flow add-node palette stays inside the window

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator building objects and flows in the Studio.

- **The object designer's tab row folds its trailing tabs into 「更多」 / "More"**, not 「高级」 / "Advanced". At a narrower window the panels that do not fit (Validations, Actions, Settings, Hooks, API) fold into one dropdown; called Advanced it read as a settings menu. The string key is now `engine.studio.data.tab.more` (it was `engine.studio.data.tab.advanced`); nothing else moves.
- **The flow designer's add-node palette is no taller than the room on the side it opens to**, kept 8 px off the window's edge. Opened from a "+" near the top of the canvas, its search box and first rows were drawn outside the window; now the list shrinks and scrolls inside the panel.
