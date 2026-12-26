---
'@object-ui/app-shell': patch
---

fix(console): a permission set's object rows say what changed, and keep their names in view on a phone

Clause-②: no
Metadata-protocol: none

Two corrections to the Object permissions table of Setup's permission sets:

- An administrator who adjusts an app's set and ticks a permission the app never mentioned, on an object the app does give access to, now sees "Adjusted · Restore" under that object, before and after the save. It read "Added by your organization · Remove", as if the app gave no access to the object. The same holds for a field the app's set names. An object or field that the app's set does not name still reads "Added by your organization". The saved permissions were right and have not changed.
- When the table is wider than the screen, as on a phone, the object names now stay in place while the other columns scroll, in left-to-right and right-to-left languages. The permission sets in Studio show the same table and get the same change. A table that fits its page looks as before.
