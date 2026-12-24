---
'@object-ui/plugin-chatbot': patch
---

fix(chat): a list you open right after the assistant changed a record no longer shows the old value first

Clause-②: no
Metadata-protocol: none

When you came back to a list, the console showed the rows it had kept from your last visit while it read the new ones. If the assistant had changed a record in the chat in between, the old value stayed on screen until that read answered. The kept rows are now dropped when the assistant's answer ends, also when it fails or you stop it, when you close the chat while it is still answering, and when you approve a change in the chat or on the AI Approvals page. The list then opens with its loading state and goes straight to the current values.
