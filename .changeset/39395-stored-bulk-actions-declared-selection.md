---
'@objectstack/spec': patch
---

fix(spec): `os migrate meta --stored --apply` rewrites a stored list view's `bulkActions` when the object's declared `actionLayout.selection` already draws its order

Clause-②: no
Metadata-protocol: none

The protocol-19 conversion `view-bulk-actions-to-action-selection` left every list of an object as stored, with a TODO, whenever the object already declared `actionLayout.selection`, without comparing it. The source half (`os migrate meta --from 18 --write`) writes exactly that arm when a list's order is not the default one, merged from every list of the object, so after the source edits a Studio-saved list view row stayed unconverted, `--stored --apply` exited 1, and its TODO prescribed the edit that was already made.

The conversion now reads the declared arm against the list's order, the way it already reads each list against the merged order of several lists: the arm agrees when it names every action the list names, its order (`pinned`, then `more`) restricted to those names is the list's, and each name is pinned exactly when it is among the list's first three. When it agrees (the arm the conversion would write, or a wider one the source half merged from more lists), the list moves and the arm is left as declared; the named actions still gain `'selection'` where they lack it. Any other arm (another order, a name moved across the `pinned`/`more` split, an action of the list not named, not an arm) is the author's arrangement: it is never overwritten, the row stays as stored, and the TODO now names the declared arm beside an arm that would keep the list's order. The workaround (re-save the view without `bulkActions`) still works.
