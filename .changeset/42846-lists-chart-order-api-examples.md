---
'@object-ui/plugin-charts': patch
'@object-ui/plugin-grid': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(ui): a refreshed chart keeps its series order, a number that opens the record lines up with its header, and three smaller faults

Clause-②: no
Metadata-protocol: none

- **Charts.** A chart on screen that gains a series on a refresh draws it in its declared place, in the bars and in the legend. Before, it came last until the page was reloaded. The chart is redrawn from the start when its set of series or their order changes, so a zoomed range resets then; new values for the same series leave it as it is.
- **Lists.** A number column that carries the record link draws its value at the right, under its header. An authored `align` on such a column is followed too.
- **Metadata lists** in Setup and Studio: a search that matches nothing no longer adds "Click New above to create the first …".
- **API Console.** The example body of an object's create and update calls uses the object's own fields: the required ones first, with a slot to fill where a record id is needed. Read-only, computed, hidden and system fields are left out. Before, every object was offered `name`.
- **New Package.** The Advanced section stays open while a package ID is typed in it. Before, it closed as soon as the text was a valid ID, at `com.ex`.

Nothing to migrate.
