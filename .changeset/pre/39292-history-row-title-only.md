---
'@object-ui/app-shell': patch
---

fix(app-shell): AI conversation history rows show the title and time only

Clause-②: no
Metadata-protocol: none

Each row in the AI conversation history (the app AI page's list and the AI panel's history) drew the last message the user sent under the conversation's title. The title names the first question, so the two lines named different things, and the second line carried whatever was sent last: a long paste, an answer copied back, or the attachment notes and `[Attached file …]` lines the model is given. A row is now its title and its time, as AI chat lists are. The last message still stands in for a missing title and is still matched by the search box.
