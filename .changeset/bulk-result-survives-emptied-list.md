---
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
---

fix(plugin-list): the result of a bulk action that empties an object list stays until it is closed

Clause-②: no
Metadata-protocol: none

On an object list page, a bulk action on the last records of a list lost its result dialog as soon as the list was
read again: the list drew its empty state in the grid's place, and the dialog went with the grid. Nobody could read
which records failed, or press Retry. The dialog now stays, over the empty state, until the person closes it. It also
stays while the list is read again, and over the error panel when that read fails. The same holds for a list grouped
on the server, and for a grid that loads its own records (a related list, a page block) when the read after the run
fails. A list that is empty from the start draws its empty state as before.
