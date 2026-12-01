---
'@object-ui/app-shell': patch
---

refactor(app-shell): the AI drawer's title-bar buttons become one shared component; the conversation list can be narrowed to a host's own rows

Clause-②: no
Metadata-protocol: none

Nothing changes for users: the AI drawer's title bar draws the same buttons in the same order (favourite, new conversation, history, the 「···」 menu with AI usage, Share and expand, and close), in the side rail, the full window and the phone sheet.

- The buttons now live in one component the drawer renders, which a host can draw without the drawer's own expand and close. The app's AI inquiry page (`ai:chat`) will draw the same row next.
- `ConversationsSidebar` takes an optional `rowFilter`: a predicate over each list row (its `metadata` included). A row it refuses is not listed, the open conversation included, and its missing preview is not read. Without it the list is scoped by agent as before.

Nothing to migrate.
