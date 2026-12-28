---
'@object-ui/app-shell': patch
---

fix(app-shell): a publish no longer takes an open record off the screen

Clause-②: no
Metadata-protocol: none

When a change was published in the same browser tab, saved in Studio or installed as a package, an open record turned into its loading skeleton until the app's data was back, and was then drawn again. What was typed there and not saved was lost, in the page as well as in its edit form. The record now stays where it is, with what is typed in it, and its related lists follow the new data once it has arrived. This holds for a record of the current app, a record of another app, and a record opened in the inbox, also when the page names an object that is not installed or that the reader may not read.

The page is still drawn again once when the app's data cannot be read again, and when the change itself makes the page need something it did not ask for before: an object added to its related lists or to the page, field history switched on, or an object deleted that the page still names.
