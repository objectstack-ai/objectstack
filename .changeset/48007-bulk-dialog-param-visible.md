---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): the dialog for several selected records hides a param its `visible` hides

An action param that its `visible` predicate hides in the dialog of one record was still asked for when several rows were selected. It is now left out there too: it is not drawn, its default is not sent, and a `required` one no longer holds back the run. A predicate that cannot be evaluated shows its param, as in the dialog of one record.
