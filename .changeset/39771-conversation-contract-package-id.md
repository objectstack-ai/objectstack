---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

feat(spec): the conversation service contract carries the app a conversation was started in

Clause-②: yes (widening)
Metadata-protocol: none

`AIConversation` gains an optional `packageId`, and so do the options of `IAIConversationService.create` and `IAIConversationService.list`: the package id of the app a conversation was started in, in the same words as the published row (`AiConversationSchema.packageId`). It is absent, never null, when no app was recorded. A service that already records the app no longer needs a local type for it, and one that does not keeps compiling. A service that ignores the new list option answers every app's conversations, so implement the filter before a caller relies on it.

`@object-ui/app-shell`: the console's chat history and new-chat requests are now typed from the published request types, so a misspelt key fails the build. The requests themselves, and the error text a user sees, are unchanged.
