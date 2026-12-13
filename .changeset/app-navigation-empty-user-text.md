---
'@objectstack/lint': patch
---

fix(lint): an app published with an empty menu is told so in the publisher's language

Clause-②: no
Metadata-protocol: none

`app-navigation-empty` now carries a user-facing sentence in every platform locale. The rule's finding sets `userTextParams.app` (the app's stored label, else its API name), and a new sibling catalog, `validate-app-shell-reach.user-text.ts`, is merged into `FINDING_USER_TEXT_CATALOG`, so the publish door's `userMessage` for an app with an empty menu reads in the request's language, with no rule id and no code. The rule id, `message` and `hint` are unchanged.
