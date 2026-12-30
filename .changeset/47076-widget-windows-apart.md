---
'@object-ui/plugin-dashboard': patch
---

fix(plugin-dashboard): a dashboard widget whose dates leave no period today shows its number without a comparison

Clause-②: no
Metadata-protocol: none

A widget with `compareTo` sends its date window apart from its filter, and the server refuses a window whose first day is after its last. Two filters gave it such a window though nobody typed one: a widget's own dates and the dashboard's that do not meet (a widget dated March under a dashboard set to January), and dates written with macros that are empty today (`{current_month_start}` to `{yesterday}`, on the 1st). The widget now sends its filter as it is, and draws no comparison, as it does for All time. A range a reader types the wrong way round is still sent, and the widget shows the server's message.
