---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

Two approvers who have the same name are drawn as two people. The record's approvals panel and the approval request's page drew them as one person who "holds 2 approver slots", so nobody could see that a second person still had to decide.

- Each of the two shows their email beside the name, as the people picker does. It is read with the reader's own access to users; a reader who may not read it still sees two people.
- When one of them has decided, the activity names that person's email too, so it is clear who approved and who is still waited on.
- One person who fills several slots is still drawn once, with the count.
