---
'@object-ui/app-shell': patch
---

fix(app-shell): an action's dialog opens a page whose label is written per language

Clause-②: no
Metadata-protocol: none

An action that opens a page with a label such as `{ en: 'Receive goods', 'zh-CN': '收货' }` showed an error in place of the page. The dialog, the side sheet and the bottom drawer now show the title in the reader's language, and English when the map does not hold it. A title or a description that code passes with the action is read the same way.
