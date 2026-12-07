---
'@object-ui/app-shell': patch
'@object-ui/plugin-list': patch
'@object-ui/i18n': patch
---

feat(app-shell): skeletons the content lands into — a page skeleton, the grid skeleton in the list page's frame, the list's first load in the same rows, one pulse, and an honest slow-load line

Clause-②: no
Metadata-protocol: none

- A page route's skeleton (the route slot, the boot frame and the page's own hold) is a page header over one wide column of two cards, no longer the record-detail skeleton.
- The grid skeleton is drawn in the frame of an object's list page: the page bar, the view bar and the condition row at the list's heights, then a header row and body rows of the grid's row height. On its first load in the grid view the list draws those same table rows below its real bars, so the grey rows turn into the grid's rows in place instead of a second loader at other offsets. A later reload, and a first load in another view, keep the stack of rows they drew before.
- Every route skeleton, the boot frame's chrome and the list's loader pulse through the one `Skeleton` primitive: one keyframe, one duration, one opacity range. The list's loader no longer fades its rows with its own opacities.
- A route skeleton still up after about 10 seconds says so in a quiet line under it: "Still loading", or "Loading slowly, retrying…" only while the data adapter reports that it is in its retry window (`reconnecting`). Once that window is spent (`error`), the skeleton gives way to an error state with Retry, which reloads the page. New `console.routeLoad.*` strings in every locale pack.
- A home skeleton (greeting, a row of app tiles, two list cards) is drawn on the workbench home: the boot frame, the route slot and the landing redirect into it draw it, and so does the workbench home's module while it loads, where a "Loading workbench home…" line used to be. An app's root, whose landing entry its URL does not name, keeps the grid skeleton.
