---
'@object-ui/app-shell': patch
---

fix(studio): the app preview keeps navigation labels readable at a 1280 px window

Clause-②: no
Metadata-protocol: none

In Studio, an app item's canvas preview drew each navigation row's label, kind,
target and full route on one line. The route could not shrink, so the label and
the target split the room left and the label read a few letters ("Capabili…").
The label now keeps its width, up to 60% of the row, and shows its full text on
hover; the target and the route truncate first, the route with its full path on
hover.
