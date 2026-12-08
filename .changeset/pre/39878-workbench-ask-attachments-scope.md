---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the workbench ask box takes attachments, and the AI drawer says "Scope: all apps" for a question asked outside any app

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who asks AI from the workbench home (desktop and the phone home).

- **Attachments:** the ask box under the workbench greeting has an attach button. It offers the same file types as the drawer's composer, shows the attached files with a way to remove each, and sends them with the question (or with a suggested question). The drawer sends them with the new thread's first message, the same way the composer sends attachments, and names any file it cannot read in that turn. A question is still required to send. Under a layout with no drawer, the files go with the question in navigation state, as the question already did.
- **Scope label:** an `ask` thread opened outside any app (the workbench home, Home, or a built-in app) shows "Scope: all apps" (zh-Hans 「范围：全部应用」) above the chat. Inside a product app nothing changes: the composer's "Viewing: …" page chip is still the only context shown. Build threads and the app's own AI page are unchanged.
- **Developer note:** `BuilderHandoffState` gains an optional `files: File[]`, and `readBuilderHandoffState` keeps only real `File` members of it.
