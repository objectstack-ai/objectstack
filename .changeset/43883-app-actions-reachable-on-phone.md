---
'@object-ui/console': patch
---

fix(console): the actions of an app can be reached on a phone in Setup, Applications

Clause-②: no
Metadata-protocol: none

On a phone, the five buttons of every app in Setup, Applications (Open, Edit, Disable, Set as default, Delete) were drawn past the right edge of the screen, and the page did not scroll to them. An app with a very long description did the same on a desktop.

The list now stays inside the screen. On a phone each app shows its buttons on a line under its name, and they, the app's checkbox and the bulk Enable and Disable buttons are 44 px touch targets. From 640 px up the page looks as it did.
