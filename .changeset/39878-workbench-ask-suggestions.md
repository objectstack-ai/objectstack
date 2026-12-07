---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the workbench's ask-AI box offers suggested questions from the person's own state, and sits above the workbench's menu on a phone

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens the workbench home where the runtime serves the `ask` agent.

- **Suggested questions under the box, up to four.** An open task assigned to the person whose due time has passed offers "Which of my tasks are overdue?"; an approval waiting on the person offers "What is waiting for my approval?"; then the questions the installed apps already declare on their AI inquiry page (the `suggestions` of an app's `ai:chat` navigation entry); and, for an administrator who may build where the runtime serves the build agent, one building suggestion, "Help me add a field to an app". A chip sends its question to a new conversation in the right-hand drawer, as the box does; the building chip opens the build agent. The chips follow the data: the overdue chip appears with the first overdue task and goes when none is left.
- **No chip on an environment with no product app**, and nothing behind the chips is read where the runtime serves no AI.
- **On a phone, the workbench's home (its menu) draws the same box above the menu.** No other app's phone home draws it.
- `@object-ui/i18n`: `workbench.ask.suggestions.overdueTasks`, `.pendingApprovals` and `.addField`, in every pack.
