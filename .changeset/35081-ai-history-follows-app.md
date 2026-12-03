---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the AI drawer's conversation history lists the app's own conversations, with an All switch

Clause-②: no
Metadata-protocol: none

Inside an app, the history in the console's AI drawer now lists the conversations started in that app, read from the list route's `packageId` filter. A two-way switch above the search box ("This app" / "All") shows every conversation instead, and moving to another app starts on that app's own list again. At Home and in the built-in apps (Setup) there is no current app: the list shows every conversation and draws no switch.

A row started in another app moves the console to that app first, and the conversation opens there; a row with no app, or started in the app in view, opens in place as before. A new conversation sends the app it starts in as `packageId` on `POST /api/v1/ai/conversations`, so the server can record it; at Home and in a built-in app it sends none.

The app's AI inquiry page (`ai:chat`) keeps its own history filter and draws no switch. The full-page `/ai` history and the empty conversation's recent list are unchanged.

`@object-ui/i18n` adds `console.ai.historyScope.label`, `console.ai.historyScope.app`, `console.ai.historyScope.all`, `console.ai.noChatsInApp` and `console.ai.noChatsInAppDescription` in every locale pack.
