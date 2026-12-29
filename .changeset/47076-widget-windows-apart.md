---
'@object-ui/plugin-dashboard': patch
---

fix(plugin-dashboard): a dashboard widget whose own dates and the dashboard's do not meet shows its number without a comparison

Clause-②: no
Metadata-protocol: none

A widget with `compareTo` sent its own date window and the dashboard's as one. When the two do not meet (a widget dated March under a dashboard set to January), that was a window whose first day is after its last, which the server now refuses. The widget sends its filter as it is instead, and draws no comparison, as it does for All time. A range a reader types the wrong way round is still sent, and the widget shows the server's message.
