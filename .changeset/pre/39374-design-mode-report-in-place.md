---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/plugin-report': patch
---

feat(console): reports are designed in place inside design mode, gated like dashboards

Clause-②: no
Metadata-protocol: none

A report no longer has an edit state of its own beside the design mode; it is designed inside it, as a dashboard is:

- while the mode is on, the report on screen is drawn in its editor: the report builder for a report it can hold, the report panel beside the report for a joined or pre-dataset one. Neither has a 「Save」, 「Discard」 or close button of its own: the bar's 「Save」 publishes the report and its 「Cancel」 drops the edit and returns the page read-only;
- the edited report is staged with the mode under its item key, so moving to another page and back keeps the edit, one 「Save」 publishes every report and dashboard edited, and the app menu's entries that open the report commit after it;
- a report that cannot be saved (a draft already pending where the save would land, a walled customization door, no installed version to customize, no package to save into, nothing authored to read) is drawn read-only with the reason when it is selected, and nothing can be staged for it;
- outside the mode, the report header's 「Edit」 enters the mode with that report selected, and so does a report opened from a Studio list; the 「×」 back to that list stays on the page and in the builder;
- who may design a report is now who may design a dashboard: a workspace admin holding metadata authoring (`manage_metadata`). The report's 「Edit」, the reports index's 「New report」 and the new-report page follow it; an admin without metadata authoring gets none of them;
- a new report is still made from the reports index, with the builder's own Save and Close, outside the mode;
- the save's result list calls a report 「Report: NAME」 in every language pack.

`ReportBuilder` (`@object-ui/plugin-report`) takes `onSave`, `onDiscard` and `onClose` as optional: a host that saves the report elsewhere hands none, and the header draws none of the three.
