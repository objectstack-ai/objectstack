---
'@object-ui/app-shell': patch
---

fix(app-shell): Setup says that people gain access only where a change gives it

Clause-②: no
Metadata-protocol: none

Restricting a field of an app's permission set listed the restriction under "This change gives the holders more than they have now", with a button that confirmed a widening. The save dialog now lists the cells the server says widen on their own, and every other change under its own heading. A save that only restricts says so, and its button reads "Restrict and save". When the saved entry also records that the field can be read, or takes out a restriction that this set does not need, the dialog says what that means for people who hold another permission set.

On Upgrade Notices, cleaning up a restriction on a field that is gone opened "Adopt the app's default?" and said that people gain access. It now asks to clean up, and where the served object no longer has the field it says what is removed and that nobody's access changes. When the server asks about any other clean-up, deletion or adoption, the dialog lists the cells it names.

What the server asks to confirm is unchanged.
