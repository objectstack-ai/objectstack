---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): dashboards are designed in place inside design mode, with the bar as the only Save/Cancel

Clause-②: no
Metadata-protocol: none

A dashboard no longer has an edit state of its own beside the design mode; it is designed inside it:

- while the mode is on, the dashboard on screen is drawn editable in place (its cards dashed, draggable and resizable, Studio's dashboard panel at the right), beside the menu's editor. Its header offers 「Add card」 and nothing that saves or discards: the bar's 「Save」 publishes it and its 「Cancel」 drops it and returns the page read-only;
- the edited dashboard is staged with the mode under its item key, so moving to another page and back keeps the edits, one 「Save」 publishes every dashboard edited, and the app menu's entries that open a dashboard commit after it;
- a dashboard that cannot be saved (a draft already pending in App Studio, a walled customization door, no installed version to customize, no package to save into) is drawn read-only with the reason when it is selected, and nothing can be staged for it;
- outside the mode, the dashboard header's 「Edit」 enters the mode with that dashboard selected, and so does the landing of a dashboard just created from the mode's 「New dashboard…」 or opened from a Studio list. The Edit is offered where the mode can be on (not on a phone);
- the mode's entry can name an item to select (`{ select: { type, name } }`), taken by the page that draws that item; the menu's 「Add menu item」 opening is taken by the menu only;
- the save's result list calls a dashboard 「Dashboard: NAME」 in every language pack.

A report's own editor still saves on its own and still holds the mode out.
