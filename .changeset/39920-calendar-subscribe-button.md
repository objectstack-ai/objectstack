---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): 「Subscribe to calendar」 on a saved calendar view

A saved calendar view (a package view or one of My views) now offers **Subscribe to calendar** in its view bar (#39920). The dialog makes the reader's private, read-only calendar link through `POST /api/v1/calendar-feeds`, shows it once with a copy button beside the warning that the link is the key, and opens it in Apple Calendar (`webcal://`), Google Calendar or Outlook. A view that already has a link offers **Reset link** instead, and a refusal is drawn in the server's words. Each event links back to the record page of the list it was subscribed from. The button's label and the dialog's strings are both in a lazy namespace (`@object-ui/i18n/namespaces/calendar-subscription`), fetched when a calendar view draws its button (the button draws once its strings are loaded), so the eager language packs carry none of them.
