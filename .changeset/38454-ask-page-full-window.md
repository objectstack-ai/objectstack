---
'@object-ui/app-shell': patch
---

feat(app-shell): the app's AI inquiry page (`ai:chat`) is the AI drawer's full-window conversation, with its history beside the chat

Clause-②: no
Metadata-protocol: none

An app's AI inquiry page now looks and works like the AI drawer filling the window:

- The history sits beside the chat, in the home state and in a conversation, with search. It lists only the conversations this page started in this app (the same rule the page's `?c=` address uses), among the newest conversations the list reads. Picking one opens it on the page under `?c=`.
- The page header carries the drawer's title-bar buttons: favourite, new conversation, a history button that folds the history away and brings it back, and the 「···」 menu with AI usage and Share. Expand and close stay the drawer's. On a phone the history covers the chat while it is open, as in the drawer's phone sheet.
- Unchanged: the entry's title, subtitle, placeholder, suggestions and scope badge on the home state with its recent conversations; the `ask` agent; the `app:PKG:ask` conversation key and `metadata.activePackageId`; the `?c=` address, which opens the home state for another app's conversation and offers a retry when the check fails; the unavailable and no-package states.
- Until a later change, a conversation starred on the page reopens in the drawer.

`ChatDockConversation` gains optional props for a host's conversation key and create metadata, a pinned agent, a history row filter, a start shown in place of the pane for a fresh question, and the conversation as the host has already read it. Without them the drawer renders as before.

Nothing to migrate.
